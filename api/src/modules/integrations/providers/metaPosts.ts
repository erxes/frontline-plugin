import type { PluginMember } from '@erxes/plugin-sdk';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { withOrg } from '#/db/client.ts';
import { readsWithCore, writesWithCore } from '#/orpc.ts';
import { conversationById } from '../../inbox/shared.ts';
import { refuseSupport } from '../../support.ts';
import type { ProviderName } from '../provider.ts';
import { askMeta, graph, metaAccount, metaAccountIn } from './metaGraph.ts';
import { Created, facebookPage, FacebookPost, publishFacebookPost } from './metaPublish.ts';
import { postOfThread } from './metaWebhook.ts';

/** A page's post or an Instagram account's media, as Meta keeps it. */
const Post = z.object({
  id: z.string(),
  content: z.string(),
  permalink: z.string().nullable(),
  /** The first of `imageUrls`. */
  imageUrl: z.string().nullable(),
  imageUrls: z.array(z.string()),
  createdAt: z.string().nullable(),
});

const FIELDS = {
  facebook:
    'id,message,permalink_url,full_picture,created_time,attachments{media{image{src}},subattachments{data{media{image{src}}}}}',
  instagram: 'id,caption,permalink,media_url,thumbnail_url,timestamp',
};

const Media = z.object({ image: z.object({ src: z.string() }).optional() }).optional();

/** What a Facebook post shows; one with several photos keeps them as `subattachments`. */
const Attachments = z.object({
  data: z.array(
    z.object({
      media: Media,
      subattachments: z.object({ data: z.array(z.object({ media: Media })) }).optional(),
    }),
  ),
});

const imagesOf = ({ data }: z.infer<typeof Attachments>) =>
  data
    .flatMap(({ media, subattachments }) => subattachments?.data ?? [{ media }])
    .flatMap(({ media }) => media?.image?.src ?? []);

/** One post in either shape Meta answers with, read as `Post`. */
const GraphPost = z
  .object({
    id: z.string(),
    message: z.string(),
    caption: z.string(),
    permalink_url: z.string(),
    permalink: z.string(),
    full_picture: z.string(),
    media_url: z.string(),
    thumbnail_url: z.string(),
    created_time: z.string(),
    timestamp: z.string(),
    attachments: Attachments,
  })
  .partial()
  .required({ id: true })
  .transform((post) => {
    const attached = post.attachments ? imagesOf(post.attachments) : [];
    const picture = post.full_picture ?? post.thumbnail_url ?? post.media_url;
    const imageUrls = attached.length ? attached : picture ? [picture] : [];

    return {
      id: post.id,
      content: post.message ?? post.caption ?? '',
      permalink: post.permalink_url ?? post.permalink ?? null,
      imageUrl: imageUrls[0] ?? null,
      imageUrls,
      createdAt: post.created_time ?? post.timestamp ?? null,
    };
  });

const Page = z.object({
  data: z.array(GraphPost),
  paging: z
    .object({ cursors: z.object({ after: z.string() }).partial(), next: z.string() })
    .partial()
    .optional(),
});

const postsPath = (provider: ProviderName, externalId: string) =>
  provider === 'instagram' ? `${externalId}/media` : `${externalId}/published_posts`;

/** The page or account, read in a transaction that ends before Meta is asked. */
const accountFor = (member: PluginMember, accountId: string) =>
  withOrg(member.orgId, (tx) => metaAccount(tx, accountId));

/** The account's posts, newest first, 25 at a time from Meta's cursor. */
const list = readsWithCore(
  PERMISSIONS.integrationView,
  z.object({ accountId: z.string(), after: z.string().optional() }),
  async (member, input) => {
    const { row, provider, token } = await accountFor(member, input.accountId);

    const page = Page.parse(
      await askMeta(
        graph(postsPath(provider, row.externalId), token, {
          query: {
            fields: FIELDS[provider],
            limit: '25',
            ...(input.after ? { after: input.after } : {}),
          },
        }),
      ),
    );

    return {
      posts: page.data,
      next: page.paging?.next ? (page.paging.cursors?.after ?? null) : null,
    };
  },
)
  .route({
    summary:
      "List a Facebook page's or Instagram account's posts from Meta, newest first, 25 at a time",
  })
  .output(z.object({ posts: z.array(Post), next: z.string().nullable() }))
  .handler(({ context: { fromCore } }) => fromCore);

export const postOf = async (
  { provider, token }: Pick<Awaited<ReturnType<typeof metaAccount>>, 'provider' | 'token'>,
  postId: string,
) => GraphPost.parse(await askMeta(graph(postId, token, { query: { fields: FIELDS[provider] } })));

/** The post a comment conversation hangs under, read from Meta; null for a chat. */
const get = readsWithCore(
  PERMISSIONS.inboxView,
  z.object({ conversationId: z.string() }),
  async (member, input) => {
    const found = await withOrg(member.orgId, async (tx) => {
      const conversation = await conversationById(tx, member, input.conversationId);
      const postId = postOfThread(conversation.externalId);

      if (!postId) return null;

      return { postId, ...(await metaAccountIn(tx, conversation.integrationId)) };
    });

    return found ? postOf(found, found.postId) : null;
  },
)
  .route({
    summary: 'Get the post a comment conversation belongs to, read from Meta; null for a chat',
  })
  .output(Post.nullable())
  .handler(({ context: { fromCore } }) => fromCore);

/** Publishes a post on a Facebook page: text, text with a link, or photos with a caption. */
const create = writesWithCore(
  PERMISSIONS.integrationManage,
  FacebookPost.extend({ accountId: z.string() }),
  async (member, input) => {
    refuseSupport(member);

    const page = await withOrg(member.orgId, (tx) => facebookPage(tx, input.accountId));

    return askMeta(publishFacebookPost(page, input));
  },
)
  .route({
    summary:
      'Publish a post on a Facebook page: text, text with a link, or up to 10 photos (`imageUrls`) with a caption',
  })
  .output(z.object({ id: z.string() }))
  .handler(({ context: { fromCore } }) => fromCore);

/** Comments under one of the account's posts or media, text only. */
const comment = writesWithCore(
  PERMISSIONS.integrationManage,
  z.object({
    accountId: z.string(),
    postId: z.string().trim().min(1),
    message: z.string().trim().min(1).max(2200),
  }),
  async (member, input) => {
    refuseSupport(member);

    const { token } = await accountFor(member, input.accountId);

    return Created.parse(
      await askMeta(
        graph(`${input.postId}/comments`, token, {
          method: 'POST',
          body: { message: input.message },
        }),
      ),
    );
  },
)
  .route({
    summary:
      'Comment under a post on a connected Facebook page or Instagram account; `postId` is a post id from `integrations.meta.posts.list`',
  })
  .output(z.object({ id: z.string() }))
  .handler(({ context: { fromCore } }) => ({ id: fromCore.id }));

export const metaPostProcedures = { list, get, create, comment };

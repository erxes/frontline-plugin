import { ORPCError } from '@orpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { type Tx, withOrg } from '#/db/client.ts';
import { metaPagePosts } from '#/db/meta.ts';
import { graph, metaAccount } from './metaGraph.ts';
import { failed } from './metaPrivateReplyResult.ts';

const MAX_PHOTOS = 10;

/** What a Facebook page publishes: text, text with a link, or up to 10 photos with a caption. */
export const FacebookPost = z.object({
  message: z.string().trim().min(1).max(5000),
  link: z.url().optional().describe('A link to preview under the text; not with photos'),
  imageUrl: z.url().optional().describe('One photo; use `imageUrls` for several'),
  imageUrls: z
    .array(z.url())
    .max(MAX_PHOTOS)
    .optional()
    .describe('Public links of up to 10 photos, shown together in one post, in this order'),
});

type FacebookPost = z.infer<typeof FacebookPost>;

type Page = Awaited<ReturnType<typeof metaAccount>>;

/** The connected Facebook page `accountId`, with its token. */
export const facebookPage = async (tx: Tx, accountId: string) => {
  const page = await metaAccount(tx, accountId);

  if (page.provider !== 'facebook')
    throw new ORPCError('BAD_REQUEST', { message: 'Posts are published on Facebook pages' });

  return page;
};

const photosOf = ({ link, imageUrl, imageUrls = [] }: FacebookPost) => {
  const photos = [...new Set([...(imageUrl ? [imageUrl] : []), ...imageUrls])];

  if (photos.length > MAX_PHOTOS)
    throw new ORPCError('BAD_REQUEST', { message: `A post takes ${MAX_PHOTOS} photos at most` });

  if (link && photos.length)
    throw new ORPCError('BAD_REQUEST', {
      message: 'A post shows a link or photos, not both: put the link in the message',
    });

  return photos;
};

const Photo = z.object({ id: z.string() });

export const Created = Photo.extend({ post_id: z.string().optional() });

/**
 * Publishes one post on the page. Several photos go up unpublished first, then the post attaches
 * them. `beforePublish` runs just before the one request that makes the post public.
 */
export const publishFacebookPost = async (
  { row, token }: Page,
  post: FacebookPost,
  beforePublish?: () => Promise<void>,
) => {
  const photos = photosOf(post);
  const [photo] = photos;

  const send = (
    edge: 'feed' | 'photos',
    body: Record<string, unknown>,
    beforeRequest?: () => Promise<void>,
  ) => graph(`${row.externalId}/${edge}`, token, { method: 'POST', body, beforeRequest });

  if (photo && photos.length === 1) {
    const body = { url: photo, caption: post.message };
    const created = Created.parse(await send('photos', body, beforePublish));

    return { id: created.post_id ?? created.id };
  }

  const uploaded = await Promise.all(
    photos.map(async (url) => Photo.parse(await send('photos', { url, published: false }))),
  );

  const body = {
    message: post.message,
    ...(post.link && { link: post.link }),
    ...(uploaded.length && { attached_media: uploaded.map(({ id }) => ({ media_fbid: id })) }),
  };

  const created = Created.parse(await send('feed', body, beforePublish));

  return { id: created.post_id ?? created.id };
};

const maybePublished = () =>
  new ORPCError('UNPROCESSABLE_CONTENT', {
    message: 'An earlier try may have published this post: check the Facebook page',
  });

/**
 * Publishes the post once per idempotency `key`, which core repeats when it retries a step. Only
 * Meta's own refusal frees the key: after a lost answer the post may be on the page already.
 */
export const publishOnce = async (page: Page, post: FacebookPost, key: string) => {
  const { orgId, id: accountId } = page.row;
  const held = eq(metaPagePosts.idempotencyKey, key);

  const [earlier] = await withOrg(orgId, (tx) => tx.select().from(metaPagePosts).where(held));

  if (earlier?.postId) return { id: earlier.postId };

  if (earlier) throw maybePublished();

  let claimed = false;

  const claim = async () => {
    const rows = await withOrg(orgId, (tx) =>
      tx
        .insert(metaPagePosts)
        .values({ orgId, accountId, idempotencyKey: key })
        .onConflictDoNothing()
        .returning({ key: metaPagePosts.idempotencyKey }),
    );

    if (!rows.length) throw maybePublished();

    claimed = true;
  };

  const { id } = await publishFacebookPost(page, post, claim).catch(async (error: unknown) => {
    if (claimed && failed(error).status === 'refused')
      await withOrg(orgId, (tx) => tx.delete(metaPagePosts).where(held));

    throw error;
  });

  await withOrg(orgId, (tx) => tx.update(metaPagePosts).set({ postId: id }).where(held));

  return { id };
};

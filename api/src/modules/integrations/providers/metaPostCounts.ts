import { z } from 'zod';
import type { MetaProvider } from '#/db/meta.ts';
import { graph } from './metaGraph.ts';
import { postsPath } from './metaPosts.ts';

/** How many posts one call lists: Meta counts each one's comments and reactions for it. */
const LISTED = '25';

const Summary = z.object({ summary: z.object({ total_count: z.number().int() }) });

/**
 * What the connection's own scopes read of a post: `pages_read_engagement` and
 * `pages_read_user_content` on Facebook, `instagram_basic` on Instagram, which gives no shares.
 */
const FIELDS = {
  facebook:
    'id,message,permalink_url,created_time,comments.filter(stream).limit(0).summary(true),reactions.limit(0).summary(total_count),shares',
  instagram: 'id,caption,permalink,timestamp,comments_count,like_count',
};

const FacebookPost = z
  .object({
    id: z.string(),
    message: z.string().default(''),
    permalink_url: z.string().nullish(),
    created_time: z.coerce.date(),
    comments: Summary.optional(),
    reactions: Summary.optional(),
    shares: z.object({ count: z.number().int() }).optional(),
  })
  .transform((post) => ({
    id: post.id,
    content: post.message,
    permalink: post.permalink_url ?? null,
    createdAt: post.created_time,
    metaComments: post.comments?.summary.total_count ?? null,
    reactions: post.reactions?.summary.total_count ?? null,
    // Meta leaves `shares` out of a post nobody shared.
    shares: post.shares?.count ?? 0,
  }));

const InstagramPost = z
  .object({
    id: z.string(),
    caption: z.string().default(''),
    permalink: z.string().nullish(),
    timestamp: z.coerce.date(),
    comments_count: z.number().int().optional(),
    // Left out when the owner hides it.
    like_count: z.number().int().optional(),
  })
  .transform((post) => ({
    id: post.id,
    content: post.caption,
    permalink: post.permalink ?? null,
    createdAt: post.timestamp,
    metaComments: post.comments_count ?? null,
    reactions: post.like_count ?? null,
    shares: null,
  }));

const Paging = z
  .object({ cursors: z.object({ after: z.string() }).partial(), next: z.string() })
  .partial()
  .optional();

const FacebookPage = z.object({ data: z.array(FacebookPost), paging: Paging });
const InstagramPage = z.object({ data: z.array(InstagramPost), paging: Paging });

export type CountedPost = z.infer<typeof FacebookPost> | z.infer<typeof InstagramPost>;

/** One post with Meta's counts. */
export const readPost = async (
  provider: MetaProvider,
  token: string,
  postId: string,
): Promise<CountedPost> => {
  const post = await graph(postId, token, { query: { fields: FIELDS[provider] } });

  return provider === 'facebook' ? FacebookPost.parse(post) : InstagramPost.parse(post);
};

/** A page of what the account published with Meta's counts, newest first, after Meta's cursor. */
export const readPublished = async (
  provider: MetaProvider,
  token: string,
  externalId: string,
  after: string | undefined,
): Promise<{ posts: CountedPost[]; next: string | null }> => {
  const answer = await graph(postsPath(provider, externalId), token, {
    query: { fields: FIELDS[provider], limit: LISTED, ...(after && { after }) },
  });

  const { data, paging } =
    provider === 'facebook' ? FacebookPage.parse(answer) : InstagramPage.parse(answer);

  return { posts: data, next: paging?.next ? (paging.cursors?.after ?? null) : null };
};

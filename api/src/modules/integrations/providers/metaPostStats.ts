import type { PluginJobDelivery } from '@erxes/core-contract';
import { enqueueJob } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, desc, eq, gt, inArray, isNull, lt, max, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { PLUGIN } from '#/config.ts';
import { JOBS } from '#/core.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { META_PROVIDERS, type MetaProvider, metaPosts } from '#/db/meta.ts';
import { logger } from '#/logger.ts';
import { writes } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { visibleIntegrations } from '../../inbox/shownIn.ts';
import { markRefused } from '../health.ts';
import { AccountRefused, type AccountRow, inOrder } from '../provider.ts';
import { ProviderRefused } from '../providerApi.ts';
import { openSecret } from '../secrets.ts';
import { COMMENT_THREAD } from '../threads.ts';
import { forgetConnection } from './metaConnection.ts';
import { graph, Secret } from './metaGraph.ts';
import { codeOf } from './metaPrivateReplyResult.ts';

/** How many of an account's posts one run reads, the last commented on first. */
const POSTS = 50;

/** How far back a post's last comment may be for a run to read it. */
const RECENT_MS = 90 * 24 * 60 * 60 * 1000;

/** A member asking again within this long starts no second run. */
const AGAIN_MS = 5 * 60 * 1000;

const Summary = z.object({ summary: z.object({ total_count: z.number().int() }) });

/**
 * What the connection's own scopes read of a post: `pages_read_engagement` and
 * `pages_read_user_content` on Facebook, `instagram_basic` on Instagram, which gives no shares.
 */
const FIELDS = {
  facebook:
    'message,permalink_url,created_time,comments.filter(stream).limit(0).summary(true),reactions.limit(0).summary(total_count),shares',
  instagram: 'caption,permalink,timestamp,comments_count,like_count',
};

const FacebookPost = z
  .object({
    message: z.string().default(''),
    permalink_url: z.string().nullish(),
    created_time: z.coerce.date().nullish(),
    comments: Summary.optional(),
    reactions: Summary.optional(),
    shares: z.object({ count: z.number().int() }).optional(),
  })
  .transform((post) => ({
    content: post.message,
    permalink: post.permalink_url ?? null,
    postedAt: post.created_time ?? null,
    metaComments: post.comments?.summary.total_count ?? null,
    reactions: post.reactions?.summary.total_count ?? null,
    // Meta leaves `shares` out of a post nobody shared.
    shares: post.shares?.count ?? 0,
  }));

const InstagramPost = z
  .object({
    caption: z.string().default(''),
    permalink: z.string().nullish(),
    timestamp: z.coerce.date().nullish(),
    comments_count: z.number().int().optional(),
    // Left out when the owner hides it.
    like_count: z.number().int().optional(),
  })
  .transform((post) => ({
    content: post.caption,
    permalink: post.permalink ?? null,
    postedAt: post.timestamp ?? null,
    metaComments: post.comments_count ?? null,
    reactions: post.like_count ?? null,
    shares: null,
  }));

const readPost = async (provider: MetaProvider, token: string, postId: string) => {
  const post = await graph(postId, token, { query: { fields: FIELDS[provider] } });

  return provider === 'facebook' ? FacebookPost.parse(post) : InstagramPost.parse(post);
};

/** Queues a run per account, one for each `dedupe` window. */
const queueRuns = (tx: Tx, orgId: string, accountIds: string[], dedupe: string) =>
  inOrder(accountIds, (accountId) =>
    enqueueJob(tx, {
      orgId,
      name: JOBS.metaPosts.name,
      payload: { accountId, since: new Date().toISOString() },
      dedupeKey: `meta-posts:${accountId}:${dedupe}`,
    }),
  );

const metaAccounts = and(
  eq(integrationAccounts.status, 'healthy'),
  inArray(integrationAccounts.provider, [...META_PROVIDERS]),
);

/** The account, and its posts customers lately commented on that no run read after `since`. */
const postsToRead = (orgId: string, accountId: string, since: Date) =>
  withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select()
      .from(integrationAccounts)
      .where(and(connectedAccount, eq(integrationAccounts.id, accountId)));

    if (!row) return null;

    const postId = sql<string>`split_part(${conversations.externalId}, ':', 2)`;

    const posts = await tx
      .select({ postId })
      .from(conversations)
      .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
      .innerJoin(messages, eq(messages.conversationId, conversations.id))
      .leftJoin(metaPosts, eq(metaPosts.postId, postId))
      .where(
        and(
          eq(integrations.accountId, accountId),
          sql`${conversations.externalId} like ${`${COMMENT_THREAD}%`}`,
          gt(messages.createdAt, new Date(since.getTime() - RECENT_MS)),
          or(isNull(metaPosts.syncedAt), lt(metaPosts.syncedAt, since)),
        ),
      )
      .groupBy(sql`1`)
      .orderBy(desc(max(messages.createdAt)), sql`1`)
      .limit(POSTS);

    return { row, postIds: posts.map((post) => post.postId) };
  });

/** Keeps what Meta says of the post, unless its account was disconnected meanwhile. */
const keepPost = (
  { orgId, id }: AccountRow,
  postId: string,
  post: Awaited<ReturnType<typeof readPost>>,
) =>
  withOrg(orgId, async (tx) => {
    const [account] = await tx
      .select({ id: integrationAccounts.id })
      .from(integrationAccounts)
      .where(and(connectedAccount, eq(integrationAccounts.id, id)))
      .for('share');

    if (!account) return;

    const read = { ...post, accountId: id, syncedAt: new Date() };

    await tx
      .insert(metaPosts)
      .values({ ...read, orgId, postId })
      .onConflictDoUpdate({ target: [metaPosts.orgId, metaPosts.postId], set: read });
  });

/** Whether Meta refused this one post, such as a deleted one, and may still give the others. */
const onlyThisPost = (error: unknown) =>
  error instanceof ProviderRefused &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 408 &&
  error.status !== 429 &&
  !['rate_limited', 'missing_permission'].includes(codeOf(error.code ?? null));

const Payload = z.object({ accountId: z.string(), since: z.coerce.date() });

/**
 * Reads the comments, reactions and shares Meta counts on an account's posts, for the Facebook
 * and Instagram report. The daily run queues one per account. Posts are read one at a time, and
 * when Meta's rate limit refuses one the job fails, so its retry waits and reads what is left.
 */
export const syncMetaPosts = async (job: PluginJobDelivery) => {
  const { data: asked } = Payload.safeParse(job.payload);

  if (!asked) {
    await withOrg(job.orgId, async (tx) => {
      const accounts = await tx
        .select({ id: integrationAccounts.id })
        .from(integrationAccounts)
        .where(metaAccounts);

      await queueRuns(
        tx,
        job.orgId,
        accounts.map(({ id }) => id),
        new Date().toISOString().slice(0, 10),
      );
    });

    return;
  }

  const found = await postsToRead(job.orgId, asked.accountId, asked.since);

  if (!found) return;

  const { row, postIds } = found;
  const provider = META_PROVIDERS.find((one) => one === row.provider);

  if (!provider) return;

  const { pageToken } = openSecret(row.orgId, row.secret, Secret);

  try {
    await inOrder(postIds, async (postId) => {
      const post = await readPost(provider, pageToken, postId).catch((error: unknown) => {
        if (!onlyThisPost(error)) throw error;

        logger.warn({ err: error, accountId: row.id, postId }, 'Meta gave no counts for a post');

        return null;
      });

      if (post) await keepPost(row, postId, post);
    });
  } catch (error) {
    // A dead token or a missing permission stays refused until someone reconnects the page.
    if (error instanceof AccountRefused) {
      forgetConnection(row.connectionId);
      await markRefused(row, error);
    } else if (
      !(error instanceof ProviderRefused) ||
      codeOf(error.code ?? null) !== 'missing_permission'
    )
      throw error;

    logger.warn({ err: error, accountId: row.id }, "Meta refused the page's post counts");
  } finally {
    await withOrg(job.orgId, (tx) =>
      tx.execute(sql`select core_live_signal(${job.orgId}, ${PLUGIN}, 'reports.meta')`),
    );
  }
};

/** Has jobs read Meta's counts again for the pages and accounts the member sees. */
export const refreshMetaPosts = writes(PERMISSIONS.inboxView)
  .route({
    summary:
      "Read the comment, reaction and share counts of your Facebook and Instagram posts from Meta again, in the background; `accounts` says how many pages' and accounts' posts",
  })
  .output(z.object({ accounts: z.number().int() }))
  .handler(async ({ context: { tx, member } }) => {
    const accounts = await tx
      .selectDistinct({ id: integrationAccounts.id })
      .from(integrationAccounts)
      .innerJoin(visibleIntegrations(member), eq(integrations.accountId, integrationAccounts.id))
      .where(metaAccounts);

    if (accounts.length === 0)
      throw new ORPCError('NOT_FOUND', {
        message: 'No working Facebook page or Instagram account to read from',
      });

    await queueRuns(
      tx,
      member.orgId,
      accounts.map(({ id }) => id),
      String(Math.floor(Date.now() / AGAIN_MS)),
    );

    return { accounts: accounts.length };
  });

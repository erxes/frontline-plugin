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
import { Secret } from './metaGraph.ts';
import { type CountedPost, readPost, readPublished } from './metaPostCounts.ts';
import { codeOf } from './metaPrivateReplyResult.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How far back a run lists what an account published: past the start of last year. */
const PUBLISHED_MS = 2 * 366 * DAY_MS;

/** How many commented posts the list left out one run reads, the last commented on first. */
const POSTS = 50;

/** How far back such a post's last comment may be for a run to read it. */
const RECENT_MS = 90 * DAY_MS;

/** A member asking again within this long starts no second run. */
const AGAIN_MS = 5 * 60 * 1000;

const Payload = z.object({
  accountId: z.string(),
  /** When the run was asked for. */
  since: z.coerce.date(),
  /** Meta's cursor of the page of posts to list, none for the newest. */
  after: z.string().optional(),
});

type Run = z.infer<typeof Payload>;

const queueRun = (tx: Tx, orgId: string, run: Run, dedupe: string) =>
  enqueueJob(tx, {
    orgId,
    name: JOBS.metaPosts.name,
    payload: { ...run, since: run.since.toISOString() },
    dedupeKey: `meta-posts:${run.accountId}:${dedupe}`,
  });

/** Queues a run per account, one for each `dedupe` window. */
const queueRuns = (tx: Tx, orgId: string, accountIds: string[], dedupe: string) =>
  inOrder(accountIds, (accountId) => queueRun(tx, orgId, { accountId, since: new Date() }, dedupe));

const metaAccounts = and(
  eq(integrationAccounts.status, 'healthy'),
  inArray(integrationAccounts.provider, [...META_PROVIDERS]),
);

/** The account's posts customers lately commented on that nothing read after `since`. */
const commentedPosts = (row: AccountRow, since: Date) =>
  withOrg(row.orgId, async (tx) => {
    const postId = sql<string>`split_part(${conversations.externalId}, ':', 2)`;

    const posts = await tx
      .select({ postId })
      .from(conversations)
      .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
      .innerJoin(messages, eq(messages.conversationId, conversations.id))
      .leftJoin(metaPosts, eq(metaPosts.id, postId))
      .where(
        and(
          eq(integrations.accountId, row.id),
          sql`${conversations.externalId} like ${`${COMMENT_THREAD}%`}`,
          gt(messages.createdAt, new Date(since.getTime() - RECENT_MS)),
          or(isNull(metaPosts.syncedAt), lt(metaPosts.syncedAt, since)),
        ),
      )
      .groupBy(sql`1`)
      .orderBy(desc(max(messages.createdAt)), sql`1`)
      .limit(POSTS);

    return posts.map((post) => post.postId);
  });

/** Keeps what Meta says of the posts, unless their account was disconnected meanwhile. */
const keepPosts = async (tx: Tx, { orgId, id }: AccountRow, posts: CountedPost[]) => {
  const [account] = await tx
    .select({ id: integrationAccounts.id })
    .from(integrationAccounts)
    .where(and(connectedAccount, eq(integrationAccounts.id, id)))
    .for('share');

  if (!account) return;

  await inOrder(posts, async (post) => {
    const read = { ...post, accountId: id, syncedAt: new Date() };

    await tx
      .insert(metaPosts)
      .values({ ...read, orgId })
      .onConflictDoUpdate({ target: [metaPosts.orgId, metaPosts.id], set: read });
  });
};

/** Whether Meta refused this one read, such as of a deleted post, and may still answer others. */
const onlyThisRead = (error: unknown) =>
  error instanceof ProviderRefused &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 408 &&
  error.status !== 429 &&
  !['rate_limited', 'missing_permission'].includes(codeOf(error.code ?? null));

/** `read`'s answer, or null when Meta refuses only it. */
const unlessRefused = <T>(read: Promise<T>, about: Record<string, unknown>) =>
  read.catch((error: unknown) => {
    if (!onlyThisRead(error)) throw error;

    logger.warn({ err: error, ...about }, 'Meta gave no counts');

    return null;
  });

/**
 * Lists one page of what the account published, and queues a run for the page after it while
 * that may hold posts young enough. Says whether it did.
 */
const listPublished = async (row: AccountRow, provider: MetaProvider, token: string, run: Run) => {
  const page = await unlessRefused(readPublished(provider, token, row.externalId, run.after), {
    accountId: row.id,
  });

  if (!page) return false;

  const { posts, next } = page;
  const last = posts.at(-1);
  const oldest = run.since.getTime() - PUBLISHED_MS;
  const more = next && last && posts.some((post) => post.createdAt.getTime() > oldest);

  await withOrg(row.orgId, async (tx) => {
    await keepPosts(tx, row, posts);

    if (more)
      await queueRun(tx, row.orgId, { ...run, after: next }, `${run.since.getTime()}:${last.id}`);
  });

  return Boolean(more);
};

/** Reads one by one the commented posts the list left out, such as ads and visitors' posts. */
const readCommented = async (row: AccountRow, provider: MetaProvider, token: string, run: Run) =>
  inOrder(await commentedPosts(row, run.since), async (postId) => {
    const post = await unlessRefused(readPost(provider, token, postId), {
      accountId: row.id,
      postId,
    });

    if (post) await withOrg(row.orgId, (tx) => keepPosts(tx, row, [post]));
  });

const accountOf = (orgId: string, accountId: string) =>
  withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select()
      .from(integrationAccounts)
      .where(and(connectedAccount, eq(integrationAccounts.id, accountId)));

    return row;
  });

/**
 * Reads the text of an account's posts and the comments, reactions and shares Meta counts on
 * them, for the Facebook and Instagram report. The daily run queues one per account, which lists
 * a page of posts and queues the next. When Meta's rate limit refuses a call the job fails, so
 * its retry waits and reads what is left.
 */
export const syncMetaPosts = async (job: PluginJobDelivery) => {
  const { data: run } = Payload.safeParse(job.payload);

  if (!run) {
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

  const row = await accountOf(job.orgId, run.accountId);
  const provider = META_PROVIDERS.find((one) => one === row?.provider);

  if (!row || !provider) return;

  const { pageToken } = openSecret(row.orgId, row.secret, Secret);

  try {
    if (await listPublished(row, provider, pageToken, run)) return;

    await readCommented(row, provider, pageToken, run);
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
  }

  await withOrg(job.orgId, (tx) =>
    tx.execute(sql`select core_live_signal(${job.orgId}, ${PLUGIN}, 'reports.meta')`),
  );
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

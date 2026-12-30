import type { PluginMember } from '@erxes/plugin-sdk';
import type { FilterFields } from '@erxes/plugin-sdk/filter';
import { and, count, eq, inArray, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import type { Tx } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { metaPosts } from '#/db/meta.ts';
import { reads } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { compileFilter, FilterInput } from '../filter.ts';
import { conversationSeenBy, visibleIntegrations } from '../inbox/shownIn.ts';
import { firstPageCount, orderOf, PageInput, PageOutput } from '../paging.ts';
import { commentThread, inboxCounts, postOf } from './meta.ts';
import { Count } from './shared.ts';

const Post = createSelectSchema(metaPosts).omit({ orgId: true }).extend({
  /** What customers wrote under it, and what members replied, in the threads the member sees. */
  comments: Count,
  replies: Count,
  commenters: Count,
  lastActivityAt: z.date().nullable(),
  /** A thread under it to read it by, or null when nobody commented. */
  conversationId: z.string().nullable(),
});

/**
 * What the report's list of posts narrows by (`ui/src/modules/reports/PostConditions.tsx`). A post
 * is in every channel its page or account answers in.
 */
const postFilter = (tx: Tx, member: PluginMember): FilterFields => {
  const visible = visibleIntegrations(member);
  const accountId = eq(integrations.accountId, metaPosts.accountId);

  return {
    'subject.id': { type: 'text', expr: metaPosts.id },
    'subject.content': { type: 'text', expr: metaPosts.content },
    'subject.createdAt': { type: 'date', expr: metaPosts.createdAt },
    'subject.integrationId': {
      type: 'select',
      array: true,
      expr: sql`array${tx.select({ id: integrations.id }).from(visible).where(accountId)}`,
    },
    'subject.channelId': {
      type: 'select',
      array: true,
      expr: sql`array${tx
        .select({ id: sql`unnest(${visible.channelIds})` })
        .from(visible)
        .where(accountId)}`,
    },
  };
};

const newestFirst = orderOf(metaPosts);

/** What the inbox holds under each of `postIds`, over all time. */
const inboxOf = async (tx: Tx, member: PluginMember, postIds: string[]) => {
  const rows = postIds.length
    ? await tx
        .select({ postId: sql<string>`${postOf}`, ...inboxCounts })
        .from(messages)
        .innerJoin(conversations, eq(conversations.id, messages.conversationId))
        .where(
          and(
            conversationSeenBy(member),
            commentThread,
            inArray(postOf, postIds),
            eq(messages.internal, false),
          ),
        )
        .groupBy(sql`1`)
    : [];

  return new Map(rows.map(({ postId, ...counts }) => [postId, counts]));
};

const NONE = { comments: 0, replies: 0, commenters: 0, lastActivityAt: null, conversationId: null };

/** The posts of the pages and accounts the member sees, commented on or not. */
export const metaPostList = reads(PERMISSIONS.inboxView)
  .route({
    summary:
      "List your Facebook pages' and Instagram accounts' posts with their comment, reaction and share counts, newest first, filtered and paged",
  })
  .input(z.object({ filter: FilterInput.filter, ...PageInput }))
  .output(z.object({ posts: z.array(Post), ...PageOutput }))
  .handler(async ({ input, context: { tx, member } }) => {
    const visible = visibleIntegrations(member);

    const matches = and(
      inArray(metaPosts.accountId, tx.select({ id: integrations.accountId }).from(visible)),
      compileFilter(postFilter(tx, member), input.filter, { me: member.userId }),
    );

    const rows = await tx
      .select()
      .from(metaPosts)
      .where(and(matches, newestFirst.after(input.cursor)))
      .orderBy(...newestFirst.orderBy)
      .limit(input.limit + 1);

    const totalCount = await firstPageCount(input.cursor, () =>
      tx.select({ value: count() }).from(metaPosts).where(matches),
    );

    const { items, nextCursor } = await newestFirst.page(tx, rows, input.limit);

    const inbox = await inboxOf(
      tx,
      member,
      items.map((post) => post.id),
    );

    return {
      posts: items.map((post) => ({ ...post, ...(inbox.get(post.id) ?? NONE) })),
      nextCursor,
      totalCount,
    };
  });

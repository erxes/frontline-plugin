import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, count, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import pLimit from 'p-limit';
import { z } from 'zod';
import { chunks, CONVERSATION_EVENTS, core, INBOX_NOTIFICATIONS } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { withOrg } from '#/db/client.ts';
import {
  CONVERSATION_STATUSES,
  conversations,
  conversationTags,
  integrations,
  messages,
} from '#/db/inbox.ts';
import { reads, readsWithCore, writes } from '#/orpc.ts';
import { compileFilter, type FilterFields } from '@erxes/plugin-sdk/filter';
import { FilterInput, filtersBy, likeText } from '../filter.ts';
import { TagChange, assertTags } from '../tags/tags.ts';
import { notifyMembers } from '../notify.ts';
import { firstPageCount, orderOf, PageInput, PageOutput } from '../paging.ts';
import { assignConversations } from './assign.ts';
import { ANSWERED } from './replyClock.ts';
import { conversationKind } from './kinds.ts';
import { channelIdsOf, conversationSeenBy, integrationConnected, shownIn } from './shownIn.ts';
import {
  Conversation,
  conversationById,
  conversationLink,
  conversationRows,
  conversationsFor,
  Ids,
  publishConversationEvents,
  readSql,
  replaceConversationTags,
  signalConversations,
  signalMembers,
  tagIdsOf,
} from './shared.ts';

/**
 * What the inbox's filter bar narrows conversations by (`ui/src/modules/inbox/InboxFilter.tsx`),
 * and a report card's filter. The query joins their integration.
 */
export const conversationFilter = (member: PluginMember): FilterFields => ({
  // Every channel it shows in: a page in several channels shows its conversations in each.
  'subject.channelId': { type: 'select', array: true, expr: channelIdsOf },
  'subject.integrationId': { type: 'select', expr: conversations.integrationId },
  'subject.kind': { type: 'select', expr: conversationKind },
  'subject.customerId': { type: 'select', expr: conversations.customerId },
  'subject.status': { type: 'select', expr: conversations.status },
  'subject.assigneeId': { type: 'member', expr: conversations.assigneeId },
  'subject.participantIds': { type: 'member', array: true, expr: conversations.participantIds },
  'subject.mentionedUserIds': { type: 'member', array: true, expr: conversations.mentionedUserIds },
  'subject.tagIds': { type: 'tags', expr: tagIdsOf },
  'subject.isRead': { type: 'boolean', expr: readSql(member) },
  'subject.customerRespondedLast': { type: 'boolean', expr: conversations.customerRespondedLast },
  // The customer waits past the channel's reply target.
  'subject.replyOverdue': {
    type: 'boolean',
    expr: sql<boolean>`(${conversations.waitingSince} is not null and ${conversations.replyBreachedAt} is not null)`,
  },
  'subject.waitingSince': { type: 'date', expr: conversations.waitingSince },
  // The old inbox's automation states: "Automation responded" is a message from neither the
  // customer nor a member, which only the bot writes; "Handed off to operator" is a person's.
  'subject.botReplied': {
    type: 'boolean',
    expr: sql<boolean>`exists (select 1 from ${messages} where ${messages.conversationId} = ${conversations.id}
      and ${messages.customerId} is null and ${messages.userId} is null and not ${messages.internal})`,
  },
  'subject.handedOff': {
    type: 'boolean',
    expr: eq(conversations.operator, 'person'),
  },
  'subject.createdAt': { type: 'date', expr: conversations.createdAt },
  'subject.lastMessageAt': { type: 'date', expr: conversations.lastMessageAt },
  'subject.resolvedAt': { type: 'date', expr: conversations.resolvedAt },
});

const ListInput = z.object({
  ...FilterInput,
  ...PageInput,
  /** One channel's inbox; without it, the main inbox across every channel. */
  channelId: z.string().min(1).optional(),
});

type ListInput = z.infer<typeof ListInput>;

/**
 * The conversations the caller sees under the filter bar, in `channelId`'s inbox when given,
 * before its search: resolved ones only when it asks for a status. The query joins their
 * integration.
 */
const shown = (member: PluginMember, { filter, channelId }: ListInput) =>
  and(
    conversationSeenBy(member),
    channelId ? shownIn(channelId) : undefined,
    filtersBy(filter, 'subject.status') ? undefined : ne(conversations.status, 'resolved'),
    compileFilter(conversationFilter(member), filter, { me: member.userId }),
  );

/**
 * The ids of the customers whose name, email or phone matches `search`. Core answers 100 at a
 * time, so past 100 matches it is asked about the customers of the conversations `shown`, by
 * id, ten requests at a time.
 */
const customersMatching = async (member: PluginMember, input: ListInput) => {
  const { search } = input;

  if (!search) return [];

  const customers = core.forOrg(member.orgId).customers;
  const first = await customers.list({ search, limit: 100 });

  if (!first.pageInfo.hasNextPage) return first.data.map((customer) => customer.id);

  const theirs = await withOrg(member.orgId, (tx) =>
    tx
      .selectDistinct({ id: conversations.customerId })
      .from(conversations)
      .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
      .where(shown(member, input)),
  );

  const limit = pLimit(10);

  const pages = await Promise.all(
    chunks(theirs.map((row) => row.id)).map((ids) =>
      limit(() => customers.list({ ids: ids.join(','), search, limit: ids.length })),
    ),
  );

  return pages.flatMap((page) => page.data.map((customer) => customer.id));
};

/**
 * The main inbox needs its own permission: without it, a member lists one channel's inbox at a
 * time. Checked before core is asked about the search.
 */
const inboxOf = (member: PluginMember, input: ListInput) => {
  if (!input.channelId && !member.can(PERMISSIONS.inboxAll))
    throw new ORPCError('FORBIDDEN', {
      message: `You need the ${PERMISSIONS.inboxAll} permission for the main inbox`,
    });

  return customersMatching(member, input);
};

/**
 * The conversations of the caller's channels, or every channel's for a member who manages them
 * all, in one channel's inbox or the main one, latest message first, `limit` at a time, narrowed by the filter bar, and how many match.
 * `search` matches the last message or the customer's name, email or phone; resolved ones show
 * only when the filter asks for a status.
 */
const list = readsWithCore(PERMISSIONS.inboxView, ListInput, inboxOf)
  .route({
    summary:
      'List conversations in your channels, latest message first, searched by text or customer, filtered and paged',
  })
  .output(
    z.object({
      conversations: z.array(Conversation),
      ...PageOutput,
    }),
  )
  .handler(async ({ input, context: { tx, member, fromCore: customerIds } }) => {
    const matches = and(
      shown(member, input),
      input.search
        ? or(
            ilike(conversations.content, likeText(input.search)),
            customerIds.length > 0
              ? sql`${conversations.customerId} = any(${sql.param(customerIds)}::text[])`
              : undefined,
          )
        : undefined,
    );

    const order = orderOf(conversations, conversations.lastMessageAt);

    const rows = await conversationRows(tx, member)
      .where(and(matches, order.after(input.cursor)))
      .orderBy(...order.orderBy)
      .limit(input.limit + 1);

    const totalCount = await firstPageCount(input.cursor, () =>
      tx
        .select({ value: count() })
        .from(conversations)
        .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
        .where(matches),
    );

    const { items, nextCursor } = await order.page(tx, rows, input.limit);

    return { conversations: items, nextCursor, totalCount };
  });

/** One conversation, for the members of its channel. */
const get = reads(PERMISSIONS.inboxView)
  .route({ summary: 'Get one conversation in a channel you belong to' })
  .input(z.object({ id: z.string() }))
  .output(Conversation)
  .handler(({ input, context: { tx, member } }) => conversationById(tx, member, input.id));

/** Tells the new assignee, after the change committed. */
const notifyAssignee = (member: PluginMember, assigneeId: string, ids: string[]) =>
  notifyMembers(member.orgId, {
    kind: INBOX_NOTIFICATIONS.assigned,
    title:
      ids.length === 1
        ? 'A conversation was assigned to you'
        : 'Conversations were assigned to you',
    link: conversationLink(ids[0] ?? ''),
    userIds: [assigneeId],
    actorUserId: member.userId,
    dedupeKey: `assigned:${assigneeId}:${ids.join(',')}`,
  });

/**
 * Assigns the conversations to a member, who takes them from the bot, or unassigns them with
 * null.
 */
const assign = writes(PERMISSIONS.inboxView)
  .route({
    summary:
      'Assign conversations to a member, who takes them over from the bot and is notified, or unassign them with null',
  })
  .input(z.object({ ids: Ids, assigneeId: z.string().nullable() }))
  .output(z.array(Conversation))
  .handler(async ({ input, context: { tx, member, afterCommit } }) => {
    const rows = await conversationsFor(tx, member, input.ids);
    const { assigneeId } = input;

    const changed = await assignConversations(tx, member.orgId, member.userId, rows, assigneeId, {
      reason: 'member',
    });

    if (assigneeId && changed.length > 0)
      afterCommit(() =>
        notifyAssignee(
          member,
          assigneeId,
          changed.map((row) => row.id),
        ),
      );

    return conversationRows(tx, member).where(inArray(conversations.id, input.ids));
  });

/** The agent, when the conversation's integration has one; else whoever answers it now. */
const agentAnswersNext = sql<string>`case when exists (
    select 1 from ${integrations}
    where ${integrations.id} = ${conversations.integrationId} and ${integrations.agentId} is not null and ${integrationConnected}
  ) then 'bot' else ${conversations.operator} end`;

/** Moves the conversations to a status. Resolving stamps who and when; reopening clears it. */
const setStatus = writes(PERMISSIONS.inboxView)
  .route({ summary: 'Move conversations to a status; resolving records who and when' })
  .input(z.object({ ids: Ids, status: z.enum(CONVERSATION_STATUSES) }))
  .output(z.array(Conversation))
  .handler(async ({ input, context: { tx, member } }) => {
    const rows = await conversationsFor(tx, member, input.ids);
    const changed = rows.filter((row) => row.status !== input.status);
    const resolved = input.status === 'resolved';

    if (changed.length > 0) {
      await tx
        .update(conversations)
        .set({
          status: input.status,
          resolvedAt: resolved ? new Date() : null,
          resolvedBy: resolved ? member.userId : null,
          // A resolved conversation keeps nobody waiting; the customer's next message starts again,
          // with the integration's agent answering it when it has one.
          ...(resolved && { ...ANSWERED, operator: agentAnswersNext }),
        })
        .where(
          inArray(
            conversations.id,
            changed.map((row) => row.id),
          ),
        );

      await publishConversationEvents(
        tx,
        member.orgId,
        member.userId,
        changed.map((row) => ({
          conversationId: row.id,
          customerId: row.customerId,
          type: CONVERSATION_EVENTS.statusChanged.type,
          summary: resolved
            ? 'Resolved the conversation'
            : `Marked the conversation ${input.status}`,
          payload: { from: row.status, to: input.status },
        })),
      );
      await signalConversations(tx, member.orgId, changed);
    }

    return conversationRows(tx, member).where(inArray(conversations.id, input.ids));
  });

/** Marks the conversation read, or unread with `read: false`, for the caller only. */
const markRead = writes(PERMISSIONS.inboxView)
  .route({ summary: 'Mark a conversation read or unread, for you only' })
  .input(z.object({ id: z.string(), read: z.boolean().default(true) }))
  .output(Conversation)
  .handler(async ({ input, context: { tx, member } }) => {
    await conversationsFor(tx, member, [input.id]);

    await tx
      .update(conversations)
      .set({
        readBy: input.read
          ? sql`array(select distinct unnest(array_append(${conversations.readBy}, ${member.userId})))`
          : sql`array_remove(${conversations.readBy}, ${member.userId})`,
        updatedAt: sql`${conversations.updatedAt}`,
      })
      .where(eq(conversations.id, input.id));

    return conversationById(tx, member, input.id);
  });

const changeTags = writes(PERMISSIONS.inboxView)
  .route({ summary: 'Add or remove one tag on the selected conversations' })
  .input(TagChange)
  .output(z.array(Conversation))
  .handler(async ({ input: { ids, tagId, action }, context: { tx, member } }) => {
    await conversationsFor(tx, member, ids);
    await assertTags(tx, 'conversation', [tagId]);

    if (action === 'add')
      await tx
        .insert(conversationTags)
        .values(ids.map((conversationId) => ({ orgId: member.orgId, conversationId, tagId })))
        .onConflictDoNothing();
    else
      await tx
        .delete(conversationTags)
        .where(
          and(inArray(conversationTags.conversationId, ids), eq(conversationTags.tagId, tagId)),
        );
    await signalMembers(tx, member.orgId, ids);
    const rows = await conversationRows(tx, member).where(inArray(conversations.id, ids));

    if (action === 'add' && rows.some((row) => row.tagIds.length > 50))
      throw new ORPCError('BAD_REQUEST', { message: 'A conversation can have at most 50 tags' });

    return rows;
  });

const setTags = writes(PERMISSIONS.inboxView)
  .route({ summary: 'Replace the tags on one conversation' })
  .input(z.object({ ids: z.array(z.string()).length(1), tagIds: z.array(z.string()).max(50) }))
  .output(z.array(Conversation))
  .handler(async ({ input, context: { tx, member } }) => {
    const { ids } = input;

    await conversationsFor(tx, member, ids);
    await replaceConversationTags(tx, member.orgId, ids, input.tagIds);

    return conversationRows(tx, member).where(inArray(conversations.id, ids));
  });

export const conversationProcedures = {
  list,
  get,
  assign,
  setStatus,
  markRead,
  changeTags,
  setTags,
};

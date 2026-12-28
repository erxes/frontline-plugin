import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, eq, getTableColumns, inArray, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { CONVERSATION_TIMELINE } from '#/core.ts';
import { PLUGIN } from '#/config.ts';
import { CALL_DIRECTIONS, CALL_STATUSES, calls } from '#/db/calls.ts';
import { AGENT_MODES } from '#/db/agentRollout.ts';
import type { Tx } from '#/db/client.ts';
import { PERMISSIONS } from '#/permissions.ts';
import {
  type CONVERSATION_STATUSES,
  conversations,
  conversationTags,
  integrations,
  messages,
} from '#/db/inbox.ts';

type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

import { visitors } from '#/db/messenger.ts';
import { channelMembers, channels } from '#/db/schema.ts';
import { publishEvents } from '../events.ts';
import { assertTags } from '../tags/tags.ts';
import { conversationKind } from './kinds.ts';
import {
  carries,
  conversationSeenBy,
  integrationConnected,
  visibleIntegrations,
} from './shownIn.ts';

/** The row without `org_id`, which the caller already knows. */
// The field values load with the record's Fields tab, not with every row.
const {
  orgId: _orgId,
  propertiesData: _propertiesData,
  agentCustomerId: _agentCustomerId,
  ...conversationColumns
} = getTableColumns(conversations);

/** The conversation's tag ids, for its row and the filter bar. */
export const tagIdsOf = sql<string[]>`array(
  select ${conversationTags.tagId} from ${conversationTags}
  where ${conversationTags.conversationId} = ${conversations.id}
  order by ${conversationTags.tagId}
)`;

/**
 * The type of the first file on the last message the customer sees, when that message has no
 * text, so the list says Photo or File instead of a blank line; `''` for a file without a type.
 */
const attachmentTypeOf = sql<string | null>`case when ${conversations.content} = '' then (
  select case when jsonb_array_length(${messages.attachments}) > 0
    then coalesce(${messages.attachments} -> 0 ->> 'type', '') end
  from ${messages}
  where ${messages.conversationId} = ${conversations.id} and not ${messages.internal}
  order by ${messages.createdAt} desc limit 1
) end`;

/** Whether the last message the customer sees was deleted, so the list says so. */
const lastDeleted = sql<boolean>`coalesce(${conversations.content} = '' and (
  select ${messages.deletedAt} is not null from ${messages}
  where ${messages.conversationId} = ${conversations.id} and not ${messages.internal}
  order by ${messages.createdAt} desc, ${messages.id} desc limit 1
), false)`;

const priorCall = alias(calls, 'prior_call');
const priorThread = alias(conversations, 'prior_thread');

/** Count misses up to this ring, after the last answer in this channel. Other channels can be private. */
const missedCalls = sql<
  number | null
>`case when ${calls.direction} = 'incoming' and ${calls.status} = 'missed' then (
  with history as (
    select ${priorCall.status}, ${priorCall.direction}, ${priorCall.startedAt}, ${priorCall.id}
    from ${calls} as ${priorCall}
    join ${conversations} as ${priorThread} on ${priorThread.id} = ${priorCall.conversationId}
    where ${priorThread.channelId} = ${conversations.channelId}
      and ${priorCall.customerId} = ${calls.customerId}
      and ${priorCall.customerPhone} = ${calls.customerPhone}
      and (${priorCall.startedAt}, ${priorCall.id}) <= (${calls.startedAt}, ${calls.id})
  )
  select count(*)::int from history
  where direction = 'incoming' and status = 'missed'
    and (started_at, id) > all (
      select started_at, id from history where status = 'answered' order by started_at desc, id desc limit 1
    )
) end`;

/** Whether `member` read the conversation since the customer last wrote. */
export const readSql = (member: PluginMember) =>
  sql<boolean>`${member.userId} = any(${conversations.readBy})`;

/** The row, its inbox kind, its integration's name, its tags, and whether the caller read it. */
export const Conversation = createSelectSchema(conversations)
  .omit({ orgId: true, readBy: true, propertiesData: true, agentCustomerId: true })
  .extend({
    /** Its integration's kind, such as `messenger`, or the thread kind its adapter splits off, such as `facebook-post`. */
    kind: z.string(),
    /** Its integration's name, which the list shows on hover of the kind's icon. */
    integrationName: z.string(),
    /** The core agent that answers its integration's conversations, if one does. */
    agentId: z.string().nullable(),
    /** Whether that agent sends its answers, or drafts them for members. */
    agentMode: z.enum(AGENT_MODES),
    /** Its channel's name, which the list shows beside the customer. */
    channelName: z.string(),
    tagIds: z.array(z.string()),
    isRead: z.boolean(),
    /** The type of the last message's file, such as `image/png`, when that message has no text. */
    attachmentType: z.string().nullable(),
    /** Whether the last message was deleted at the provider. */
    lastDeleted: z.boolean(),
    /** A call has its own conversation. Its fields stay null without call access. */
    callDirection: z.enum(CALL_DIRECTIONS).nullable(),
    callStatus: z.enum(CALL_STATUSES).nullable(),
    missedCallCount: z.number().nullable(),
    /**
     * The email or phone its messenger visitor typed that another customer already has, which
     * core kept off their lead; null otherwise.
     */
    takenEmail: z.string().nullable(),
    takenPhone: z.string().nullable(),
  });

/** Conversations as the caller sees them; with `ownOnly`, only their own channels', as the inbox lists them. */
export const conversationRows = (tx: Tx, member: PluginMember, scope?: { ownOnly: boolean }) => {
  const { readBy, ...columns } = conversationColumns;
  const visible = visibleIntegrations(member, scope);

  return tx
    .select({
      ...columns,
      kind: conversationKind,
      integrationName: visible.name,
      agentId: sql<string | null>`case when ${integrationConnected} then ${visible.agentId} end`,
      agentMode: visible.agentMode,
      channelName: channels.name,
      tagIds: tagIdsOf,
      isRead: readSql(member),
      attachmentType: attachmentTypeOf,
      lastDeleted,
      callDirection: calls.direction,
      callStatus: calls.status,
      missedCallCount: missedCalls,
      takenEmail: visitors.takenEmail,
      takenPhone: visitors.takenPhone,
    })
    .from(conversations)
    .innerJoin(visible, eq(visible.id, conversations.integrationId))
    .innerJoin(channels, eq(channels.id, conversations.channelId))
    .leftJoin(visitors, eq(visitors.customerId, conversations.customerId))
    .leftJoin(
      calls,
      member.can(PERMISSIONS.callView) ? eq(calls.conversationId, conversations.id) : sql`false`,
    )
    .$dynamic();
};

/** One conversation as the caller sees it, or NOT_FOUND. */
export const conversationById = async (tx: Tx, member: PluginMember, id: string) => {
  const [conversation] = await conversationRows(tx, member).where(eq(conversations.id, id));

  if (!conversation) throw new ORPCError('NOT_FOUND', { message: 'No such conversation' });

  return conversation;
};

/** Up to 100 distinct conversation ids, as a selection sends them. */
export const Ids = z
  .array(z.string())
  .min(1)
  .max(100)
  .transform((ids) => [...new Set(ids)]);

/**
 * The conversations of `ids` the caller sees, locked for the rest of the transaction, all of
 * them or NOT_FOUND. Locked in id order, so two changes to the same conversations can't deadlock.
 */
export const conversationsFor = async (tx: Tx, member: PluginMember, ids: string[]) => {
  const rows = await tx
    .select(conversationColumns)
    .from(conversations)
    .where(and(inArray(conversations.id, ids), conversationSeenBy(member)))
    .orderBy(conversations.id)
    .for('update', { of: conversations });

  if (rows.length !== ids.length)
    throw new ORPCError('NOT_FOUND', { message: 'No such conversation' });

  return rows;
};

/** One entry on a conversation's timeline in core, and on its customer's. */
export type ConversationEvent = {
  conversationId: string;
  customerId: string;
  type: string;
  /** What the timeline shows; an event without one, such as an automation trigger, isn't shown. */
  summary: string | null;
  payload: Record<string, unknown>;
  /** The members core tells, with the notification's title; the kind is the event's type. */
  notify?: { userIds: string[]; title: string };
};

/**
 * Publishes the events with core's `core_publish_event()` in the caller's transaction, so they
 * land on the conversation's and its customer's Activity tab exactly when the change commits.
 * `actorId` is the member who acted; without one the plugin did.
 */
export const publishConversationEvents = (
  tx: Tx,
  orgId: string,
  actorId: string | null,
  events: ConversationEvent[],
) =>
  publishEvents(
    tx,
    {
      orgId,
      actorUserId: actorId,
      entityType: CONVERSATION_TIMELINE,
      linkOf: conversationLink,
      audited: false,
    },
    events.map(({ conversationId, ...event }) => ({ ...event, entityId: conversationId })),
  );

/** A conversation's status in an update: `to` when it is `from`, else as it was. */
export const statusFrom = (from: ConversationStatus, to: ConversationStatus) =>
  sql<ConversationStatus>`case when ${eq(conversations.status, from)} then ${to} else ${conversations.status} end`;

/** Where web opens a conversation. */
export const conversationLink = (id: string) =>
  `/${PLUGIN}/inbox?conversationId=${encodeURIComponent(id)}`;

/** The Postgres channel the public messenger stream listens on (`messenger/stream.ts`). */
export const VISITOR_CHANNEL = 'frontline_visitors';

/**
 * What a visitor's stream hears: a conversation changed or a member is typing in it, or one of
 * their tickets changed. Each names the conversation's or the ticket's id. `merged` names the
 * customer they were merged into: the stream closes, and the messenger opens it again as them.
 */
export const VISITOR_EVENTS = ['changed', 'typing', 'ticket', 'merged'] as const;

type Notified = { id: string; customerId: string };

const visitorNotices = (
  orgId: string,
  changed: Notified[],
  event: (typeof VISITOR_EVENTS)[number],
) =>
  changed.map(({ id, customerId }) => {
    const payload = JSON.stringify({ orgId, id, customerId, event });

    return sql`pg_notify(${VISITOR_CHANNEL}, ${payload})`;
  });

/** Sends `notices` in one statement; each goes out once the transaction commits. */
const send = (tx: Tx, notices: SQL[]) =>
  notices.length > 0 ? tx.execute(sql`select ${sql.join(notices, sql`, `)}`) : undefined;

/** Tells each conversation's visitor of `event` once the transaction commits. */
export const notifyVisitors = async (
  tx: Tx,
  orgId: string,
  changed: Notified[],
  event: (typeof VISITOR_EVENTS)[number] = 'changed',
) => {
  await send(tx, visitorNotices(orgId, changed, event));
};

/** The live topic a conversation's typing visitor signals on, for the members who have it open. */
export const typingTopic = (conversationId: string) => `typing.${conversationId.toLowerCase()}`;

/** The live topic of one conversation's changes, for the members who have it open. */
export const conversationTopic = (conversationId: string) =>
  `conversation.${conversationId.toLowerCase()}`;

/** `conversations` for the list and counts, then each changed conversation's own topic. */
const memberSignals = (orgId: string, ids: string[]) =>
  ['conversations', ...new Set(ids.map(conversationTopic))].map(
    (topic) => sql`core_live_signal(${orgId}, ${PLUGIN}, ${topic})`,
  );

/**
 * Tells the organisation's open inbox screens that the conversations of `ids` changed, once the
 * change commits: every screen hears `conversations`, and one showing a conversation hears its
 * `conversationTopic`. Neither carries the change: each refetches what it may see. Postgres sends
 * a signal once per transaction, however often it is raised in it.
 */
export const signalMembers = async (tx: Tx, orgId: string, ids: string[]) => {
  await send(tx, memberSignals(orgId, ids));
};

/**
 * Replaces each conversation's tags with the given conversation tags, once each, and tells the
 * members who see them. A call's tags are its conversation's.
 */
export const replaceConversationTags = async (
  tx: Tx,
  orgId: string,
  ids: string[],
  picked: string[],
) => {
  const tagIds = [...new Set(picked)];

  await assertTags(tx, 'conversation', tagIds);
  await tx.delete(conversationTags).where(inArray(conversationTags.conversationId, ids));

  if (tagIds.length > 0)
    await tx
      .insert(conversationTags)
      .values(
        ids.flatMap((conversationId) => tagIds.map((tagId) => ({ orgId, conversationId, tagId }))),
      );

  await signalMembers(tx, orgId, ids);
};

/**
 * Tells the members of every channel the conversation shows in that its customer wrote, once the
 * message commits, for the inbox's new-message sound. The topic names the conversation, so a
 * member who has it open on screen hears nothing. Channels with no members tell no one.
 */
export const signalArrival = async (
  tx: Tx,
  orgId: string,
  conversation: { id: string; integrationId: string },
) => {
  const topic = `arrived.${conversation.id.toLowerCase()}`;

  await tx.execute(sql`select core_live_signal(${orgId}, ${PLUGIN}, ${topic}, members.ids)
    from (select array_agg(distinct ${channelMembers.userId}) as ids from ${channelMembers}
      inner join ${integrations} on ${integrations.channelId} = ${channelMembers.channelId}
      where ${carries(integrations, conversation.integrationId)}) members
    where members.ids is not null`);
};

/** Signals the members as `signalMembers` does, and tells each conversation's visitor. */
export const signalConversations = async (tx: Tx, orgId: string, changed: Notified[]) => {
  await send(tx, [
    ...memberSignals(
      orgId,
      changed.map(({ id }) => id),
    ),
    ...visitorNotices(orgId, changed, 'changed'),
  ]);
};

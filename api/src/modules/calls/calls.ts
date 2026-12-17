import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, count, desc, eq, exists, getTableColumns, gt, ilike, inArray, or } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import type { Tx } from '#/db/client.ts';
import {
  CALL_DIRECTIONS,
  CALL_STATUSES,
  CALLBACK_OUTCOMES,
  callOperators,
  callQueues,
  calls,
} from '#/db/calls.ts';
import { conversations } from '#/db/inbox.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { StoredFile } from '#/db/table.ts';
import { reads, writes } from '#/orpc.ts';
import { conversationSeenBy } from '../inbox/shownIn.ts';
import type { FilterFields } from '@erxes/plugin-sdk/filter';
import { compileFilter, FilterInput, likeText } from '../filter.ts';
import { queueRecording, signalCalls } from '../integrations/providers/call/record.ts';
import { replaceConversationTags, tagIdsOf } from '../inbox/shared.ts';
import { firstPageCount, orderOf, PageInput, PageOutput } from '../paging.ts';

const { orgId: _orgId, ...callColumns } = getTableColumns(calls);

/** The row's columns, with the line it came through, its queue's name and its conversation's tags. */
export const callFields = {
  ...callColumns,
  accountName: integrationAccounts.name,
  provider: integrationAccounts.provider,
  queueName: callQueues.name,
  tagIds: tagIdsOf,
};

/** The row, with the line it came through and its conversation's tags. */
export const Call = createSelectSchema(calls, {
  direction: z.enum(CALL_DIRECTIONS),
  status: z.enum(CALL_STATUSES),
  callbackOutcome: z.enum(CALLBACK_OUTCOMES).nullable(),
  recording: () => StoredFile.nullable(),
})
  .omit({ orgId: true })
  .extend({
    accountName: z.string(),
    provider: z.string(),
    queueName: z.string().nullable(),
    tagIds: z.array(z.string()),
  });

/**
 * Calls, each with the name its queue goes by in settings, or null for a queue no admin added.
 * Callers narrow them to the ones the member sees with `conversationSeenBy`.
 */
export const callRows = (tx: Tx) =>
  tx
    .select(callFields)
    .from(calls)
    .innerJoin(conversations, eq(conversations.id, calls.conversationId))
    .innerJoin(integrationAccounts, eq(integrationAccounts.id, calls.accountId))
    .leftJoin(
      callQueues,
      and(eq(callQueues.accountId, calls.accountId), eq(callQueues.queue, calls.queue)),
    )
    .$dynamic();

/**
 * The `subject.<field>` paths the call list's filter bar names, and a report card's. The query
 * joins the call's conversation.
 */
export const CALL_FILTER: FilterFields = {
  'subject.channelId': { type: 'select', expr: conversations.channelId },
  'subject.status': { type: 'select', expr: calls.status },
  'subject.direction': { type: 'select', expr: calls.direction },
  'subject.customerPhone': { type: 'text', expr: calls.customerPhone, trigram: true },
  'subject.number': { type: 'text', expr: calls.number },
  'subject.queue': { type: 'select', expr: calls.queue },
  'subject.extension': { type: 'text', expr: calls.extension },
  'subject.answeredBy': { type: 'member', expr: calls.answeredBy },
  'subject.startedAt': { type: 'date', expr: calls.startedAt },
  'subject.durationSec': { type: 'number', expr: calls.durationSec },
  'subject.tagIds': { type: 'tags', expr: tagIdsOf },
};

export const callOrder = orderOf(calls, calls.startedAt);

/** The calls of the caller's channels, newest first, narrowed by the filter bar. */
const list = reads(PERMISSIONS.callView)
  .route({
    summary: "List your channels' calls, newest first, searched by phone, filtered and paged",
  })
  .input(z.object({ ...FilterInput, ...PageInput }))
  .output(z.object({ calls: z.array(Call), ...PageOutput }))
  .handler(async ({ input, context: { tx, member } }) => {
    const matches = and(
      conversationSeenBy(member),
      input.search ? ilike(calls.customerPhone, likeText(input.search)) : undefined,
      compileFilter(CALL_FILTER, input.filter, { me: member.userId }),
    );

    const rows = await callRows(tx)
      .where(and(matches, callOrder.after(input.cursor)))
      .orderBy(...callOrder.orderBy)
      .limit(input.limit + 1);

    const totalCount = await firstPageCount(input.cursor, () =>
      tx
        .select({ value: count() })
        .from(calls)
        .innerJoin(conversations, eq(conversations.id, calls.conversationId))
        .where(matches),
    );

    const { items, nextCursor } = await callOrder.page(tx, rows, input.limit);

    return { calls: items, nextCursor, totalCount };
  });

/**
 * The calls that are the member's to know of: their channels', a live call they answered, or one ringing on their
 * extension, as the softphone's current call is.
 */
export const theirCall = (tx: Tx, member: PluginMember) => {
  const onTheirPhone = exists(
    tx
      .select({ id: callOperators.id })
      .from(callOperators)
      .where(
        and(
          eq(callOperators.userId, member.userId),
          eq(callOperators.accountId, calls.accountId),
          eq(callOperators.extension, calls.extension),
        ),
      ),
  );

  const connected = exists(
    tx
      .select({ id: integrationAccounts.id })
      .from(integrationAccounts)
      .where(and(connectedAccount, eq(integrationAccounts.id, calls.accountId))),
  );

  return or(
    conversationSeenBy(member),
    and(
      connected,
      inArray(calls.status, ['ringing', 'active']),
      or(eq(calls.answeredBy, member.userId), onTheirPhone),
    ),
  );
};

/** How many calls with this customer are the member's to know of (`theirCall`). */
export const callCountWith = async (tx: Tx, member: PluginMember, customerId: string) => {
  const [total] = await tx
    .select({ value: count() })
    .from(calls)
    .innerJoin(conversations, eq(conversations.id, calls.conversationId))
    .where(and(eq(calls.customerId, customerId), theirCall(tx, member)));

  return total?.value ?? 0;
};

const callById = async (tx: Tx, member: PluginMember, id: string) => {
  const [row] = await callRows(tx).where(and(eq(calls.id, id), conversationSeenBy(member)));

  if (!row) throw new ORPCError('NOT_FOUND', { message: 'No such call' });

  return row;
};

/** One call of the caller's channels, or of the inbox conversation it lives in. */
const get = reads(PERMISSIONS.callView)
  .route({ summary: 'Get one call by its id or by the inbox conversation it belongs to' })
  .input(z.union([z.object({ id: z.string() }), z.object({ conversationId: z.string() })]))
  .output(Call)
  .handler(async ({ input, context: { tx, member } }) => {
    if ('id' in input) return callById(tx, member, input.id);

    const [row] = await callRows(tx).where(
      and(eq(calls.conversationId, input.conversationId), conversationSeenBy(member)),
    );

    if (!row) throw new ORPCError('NOT_FOUND', { message: 'No such call' });

    return row;
  });

/** Asks the PBX for a call's recording again, for one it hadn't written yet. */
const fetchRecording = writes(PERMISSIONS.callView)
  .route({ summary: "Ask the PBX again for a call's recording, if it isn't saved yet" })
  .input(z.object({ id: z.string() }))
  .output(Call)
  .handler(async ({ input, context: { tx, member } }) => {
    const row = await callById(tx, member, input.id);

    if (row.provider !== 'call' || (row.status !== 'answered' && row.status !== 'voicemail'))
      throw new ORPCError('BAD_REQUEST', {
        message: 'Only answered PBX calls and voicemail can have recordings',
      });

    if (!row.recording) {
      const [line] = await tx
        .select({ id: integrationAccounts.id })
        .from(integrationAccounts)
        .where(and(connectedAccount, eq(integrationAccounts.id, row.accountId)));

      if (!line) throw new ORPCError('BAD_REQUEST', { message: 'Reconnect this phone line first' });
      await queueRecording(tx, member.orgId, row.id);
    }

    return row;
  });

/**
 * Replaces the tags of the call's conversation with the given conversation tags, on a call that
 * is the member's to know of (`theirCall`), so the operator on it tags it from their phone; tells
 * every open call list and the members who see the conversation.
 */
const setTags = writes(PERMISSIONS.callView)
  .route({
    summary: "Replace the tags of a call of yours, its conversation's, with conversation tags",
  })
  .input(z.object({ id: z.string(), tagIds: z.array(z.string()).max(50) }))
  .output(Call)
  .handler(async ({ input, context: { tx, member } }) => {
    const theirs = and(eq(calls.id, input.id), theirCall(tx, member));
    const [found] = await callRows(tx).where(theirs);

    if (!found) throw new ORPCError('NOT_FOUND', { message: 'No such call' });

    await replaceConversationTags(tx, member.orgId, [found.conversationId], input.tagIds);
    await signalCalls(tx, member.orgId);

    const [tagged] = await callRows(tx).where(theirs);

    return tagged ?? found;
  });

/**
 * How long a CallPro call rings for the members at most: CallPro posts how it ended, and a call
 * whose end never came stops ringing after this.
 */
const CALLPRO_RING_MS = 2 * 60 * 1000;

/**
 * The CallPro calls ringing now in the caller's channels, newest first. CallPro rings no
 * softphone, so the members' browsers ring for these.
 */
const ringing = reads(PERMISSIONS.callView)
  .route({ summary: 'List the CallPro calls ringing now in your channels, newest first' })
  .input(z.object({}))
  .output(z.array(Call))
  .handler(({ context: { tx, member } }) =>
    callRows(tx)
      .where(
        and(
          connectedAccount,
          eq(integrationAccounts.provider, 'callpro'),
          eq(calls.status, 'ringing'),
          gt(calls.startedAt, new Date(Date.now() - CALLPRO_RING_MS)),
          conversationSeenBy(member),
        ),
      )
      .orderBy(desc(calls.startedAt))
      .limit(10),
  );

export const callListProcedures = { list, get, fetchRecording, setTags, ringing };

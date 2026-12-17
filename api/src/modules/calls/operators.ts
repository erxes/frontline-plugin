import { ORPCError } from '@orpc/server';
import { and, eq, getTableColumns, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { withOrg } from '#/db/client.ts';
import {
  callOperatorEvents,
  callOperators,
  callQueues,
  OPERATOR_CAUSES,
  OPERATOR_STATUSES,
} from '#/db/calls.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { reads, writes, writesWithCore } from '#/orpc.ts';
import { stillConnected } from '../integrations/store.ts';
import type { AccountRow } from '../integrations/provider.ts';
import { call, pbxOf } from '../integrations/providers/call/call.ts';
import { logOperatorStatus } from '../integrations/providers/call/lines.ts';
import { pbxAction, pbxFailed } from '../integrations/providers/call/pbx.ts';
import { signalCalls } from '../integrations/providers/call/record.ts';

/** One change of an operator's status, as the queue board's history lists it. */
export const OperatorEvent = createSelectSchema(callOperatorEvents, {
  status: z.enum(OPERATOR_STATUSES),
  cause: z.enum(OPERATOR_CAUSES),
}).omit({ orgId: true });

/** Pauses or resumes `extension` in the queues of the account's PBX. */
export const pauseInPbx = (account: AccountRow, extension: string, paused: boolean) =>
  pbxAction(pbxOf(call.open(account).account), 'pauseUnpauseQueueAgent', z.unknown(), {
    operatetype: paused ? 'pause' : 'unpause',
    interface: extension,
  });

/** `column` of the operator's latest status change, or null before any. */
const lastChange = <T extends AnyPgColumn>(column: T) =>
  sql`(
    select ${column} from ${callOperatorEvents}
    where ${callOperatorEvents.accountId} = ${callOperators.accountId}
      and ${callOperatorEvents.extension} = ${callOperators.extension}
    order by ${callOperatorEvents.createdAt} desc, ${callOperatorEvents.id} desc limit 1
  )`.mapWith(column);

/** Since when the operator has had their status, who set it, and the reason they paused. */
const statusNow = {
  since: lastChange(callOperatorEvents.createdAt),
  cause: lastChange(callOperatorEvents.cause),
  reason: lastChange(callOperatorEvents.reason),
};

const Agent = createSelectSchema(callOperators)
  .omit({ orgId: true, sipSecret: true })
  .extend({
    status: z.enum(OPERATOR_STATUSES),
    accountName: z.string(),
    since: z.date().nullable(),
    cause: z.enum(OPERATOR_CAUSES).nullable(),
    reason: z.string().nullable(),
  });

/** The operator's rows on the live boards of its PBX's queues, for a subquery to add up. */
const onBoards = sql`
  from ${callQueues},
    jsonb_array_elements(coalesce(${callQueues.live} -> 'agents', '[]'::jsonb)) as agent
  where ${callQueues.accountId} = ${callOperators.accountId}
    and agent ->> 'extension' = ${callOperators.extension}`;

/** The sum of a counter across the operator's boards, or null when any board lacks it. */
const summed = (field: string, type: 'int' | 'real') =>
  sql<
    number | null
  >`(select case when count(*) = count(agent ->> ${field}) then sum((agent ->> ${field})::${sql.raw(type)}) end ${onBoards})`.mapWith(
    Number,
  );

/** The day so far across the operator's queues, as the PBX's live boards last counted it. */
const today = {
  answered: summed('answered', 'int'),
  abandoned: summed('abandoned', 'int'),
  talkSeconds: summed('talkSeconds', 'real'),
  heardAt: sql<Date | null>`(select max(${callQueues.liveAt}) ${onBoards})`.mapWith(
    callQueues.liveAt,
  ),
};

const AgentToday = Agent.extend({
  answered: z.number().nullable(),
  abandoned: z.number().nullable(),
  talkSeconds: z.number().nullable(),
  /** When a live board last named the extension; null before any did. */
  heardAt: z.date().nullable(),
});

const {
  orgId: _operatorOrg,
  sipSecret: _sipSecret,
  ...operatorColumns
} = getTableColumns(callOperators);

/**
 * The caller's extensions on each PBX, with their queue status as the PBX or the caller last set
 * it, since when and why, and their day so far.
 */
const mine = reads(PERMISSIONS.callView)
  .route({
    summary:
      'List your extensions on each PBX, with your queue status, since when and why, and your day so far',
  })
  .input(z.object({}))
  .output(z.array(AgentToday))
  .handler(({ context: { tx, member } }) =>
    tx
      .select({
        ...operatorColumns,
        accountName: integrationAccounts.name,
        ...statusNow,
        ...today,
      })
      .from(callOperators)
      .innerJoin(
        integrationAccounts,
        and(connectedAccount, eq(integrationAccounts.id, callOperators.accountId)),
      )
      .where(eq(callOperators.userId, member.userId))
      .orderBy(integrationAccounts.name),
  );

/** The reasons a member pauses for are free text; the softphone offers a few. */
const Reason = z.string().trim().max(60);

/**
 * Pauses or resumes the caller in their PBX's queues: a paused agent gets no queue calls. The
 * PBX is told first, outside the transaction, and its refusal changes nothing. The change, with
 * the reason for a pause, goes into the operator's history.
 */
const setStatus = writesWithCore(
  PERMISSIONS.callView,
  z.object({
    accountId: z.string(),
    status: z.enum(['available', 'paused']),
    reason: Reason.optional(),
  }),
  async (member, input) => {
    const found = await withOrg(member.orgId, async (tx) => {
      const [row] = await tx
        .select({ operator: operatorColumns, account: integrationAccounts })
        .from(callOperators)
        .innerJoin(
          integrationAccounts,
          and(connectedAccount, eq(integrationAccounts.id, callOperators.accountId)),
        )
        .where(
          and(
            eq(callOperators.accountId, input.accountId),
            eq(callOperators.userId, member.userId),
          ),
        );

      return row;
    });

    if (!found) throw new ORPCError('NOT_FOUND', { message: 'You have no extension on this PBX' });

    await pauseInPbx(found.account, found.operator.extension, input.status === 'paused').catch(
      pbxFailed,
    );

    return { operatorId: found.operator.id, account: found.account };
  },
)
  .route({
    summary:
      "Pause, with a reason, or resume yourself in a PBX's queues; while paused you get no queue calls",
  })
  .output(Agent)
  .handler(async ({ input, context: { tx, member, fromCore } }) => {
    if (!(await stillConnected(tx, fromCore.account))) throw new ORPCError('NOT_FOUND');

    const [saved] = await tx
      .update(callOperators)
      .set({ status: input.status })
      .where(eq(callOperators.id, fromCore.operatorId))
      .returning(operatorColumns);

    if (!saved) throw new ORPCError('NOT_FOUND', { message: 'You have no extension on this PBX' });

    const reason = (input.status === 'paused' && input.reason) || null;

    const { accountId, userId, extension } = saved;

    await logOperatorStatus(tx, member.orgId, [
      { accountId, userId, extension, status: input.status, cause: 'member', reason },
    ]);

    await signalCalls(tx, member.orgId);

    return {
      ...saved,
      accountName: fromCore.account.name,
      since: new Date(),
      cause: 'member' as const,
      reason,
    };
  });

/**
 * The caller's softphone is signed in on the line. A softphone says so every 30 seconds; one
 * quiet for 2 minutes gets its member paused (`operatorWatch.ts`).
 */
const heartbeat = writes(PERMISSIONS.callView)
  .route({
    summary:
      'Tell frontline your softphone is signed in on a line, so it does not pause you as offline',
  })
  .input(z.object({ accountId: z.string() }))
  .output(z.object({ seen: z.boolean() }))
  .handler(async ({ input, context: { tx, member } }) => {
    const seen = await tx
      .update(callOperators)
      .set({ seenAt: new Date() })
      .where(
        and(eq(callOperators.accountId, input.accountId), eq(callOperators.userId, member.userId)),
      )
      .returning({ id: callOperators.id });

    return { seen: seen.length > 0 };
  });

export const agentProcedures = { mine, setStatus, heartbeat };

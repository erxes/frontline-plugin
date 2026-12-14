import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, eq, getTableColumns, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { callOperators, callQueues, OPERATOR_STATUSES, QueueLive } from '#/db/calls.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { reads, writesWithCore } from '#/orpc.ts';
import { stillConnected } from '../integrations/store.ts';
import { managesAll } from '../channels/access.ts';
import { call, pbxOf } from '../integrations/providers/call/call.ts';
import { pbxAction, pbxFailed } from '../integrations/providers/call/pbx.ts';
import { signalCalls } from '../integrations/providers/call/record.ts';

const { orgId: _orgId, live: _live, ...queueColumns } = getTableColumns(callQueues);

const Queue = createSelectSchema(callQueues)
  .omit({ orgId: true, live: true })
  .extend({ accountName: z.string() });

/** Whether the caller answers the queue's PBX, or manages every channel. */
const answersSql = (member: PluginMember) =>
  managesAll(member)
    ? undefined
    : sql`exists (
        select 1 from ${callOperators}
        where ${callOperators.accountId} = ${callQueues.accountId}
          and ${callOperators.userId} = ${member.userId}
      )`;

const queueRows = (tx: Tx, member: PluginMember) =>
  tx
    .select({ ...queueColumns, accountName: integrationAccounts.name })
    .from(callQueues)
    .innerJoin(
      integrationAccounts,
      and(connectedAccount, eq(integrationAccounts.id, callQueues.accountId)),
    )
    .where(answersSql(member))
    .$dynamic();

/** The queues of the PBXs the caller answers, with their counters for the day. */
const list = reads(PERMISSIONS.callView)
  .route({ summary: "List the call queues of the PBXes you answer, with today's counters" })
  .input(z.object({}))
  .output(z.array(Queue))
  .handler(({ context: { tx, member } }) =>
    queueRows(tx, member).orderBy(integrationAccounts.name, callQueues.queue),
  );

/** One queue, with its live board as the PBX last sent it. */
const get = reads(PERMISSIONS.callView)
  .route({ summary: 'Get one call queue with its live board as the PBX last sent it' })
  .input(z.object({ id: z.string() }))
  .output(Queue.extend({ live: QueueLive.nullable(), liveAt: z.date().nullable() }))
  .handler(async ({ input, context: { tx, member } }) => {
    const [row] = await tx
      .select({ ...queueColumns, accountName: integrationAccounts.name, live: callQueues.live })
      .from(callQueues)
      .innerJoin(
        integrationAccounts,
        and(connectedAccount, eq(integrationAccounts.id, callQueues.accountId)),
      )
      .where(and(eq(callQueues.id, input.id), answersSql(member)));

    if (!row) throw new ORPCError('NOT_FOUND', { message: 'No such queue' });

    return row;
  });

const Agent = createSelectSchema(callOperators)
  .omit({ orgId: true, sipSecret: true })
  .extend({ status: z.enum(OPERATOR_STATUSES), accountName: z.string() });

/** The operator's rows on the live boards of its PBX's queues, for a subquery to add up. */
const onBoards = sql`
  from ${callQueues},
    jsonb_array_elements(coalesce(${callQueues.live} -> 'agents', '[]'::jsonb)) as agent
  where ${callQueues.accountId} = ${callOperators.accountId}
    and agent ->> 'extension' = ${callOperators.extension}`;

/** The day so far across the operator's queues, as the PBX's live boards last counted it. */
const today = {
  answered: sql<
    number | null
  >`(select case when count(*) = count(agent ->> 'answered') then sum((agent ->> 'answered')::int) end ${onBoards})`.mapWith(
    Number,
  ),
  abandoned: sql<
    number | null
  >`(select case when count(*) = count(agent ->> 'abandoned') then sum((agent ->> 'abandoned')::int) end ${onBoards})`.mapWith(
    Number,
  ),
  talkSeconds: sql<
    number | null
  >`(select case when count(*) = count(agent ->> 'talkSeconds') then sum((agent ->> 'talkSeconds')::real) end ${onBoards})`.mapWith(
    Number,
  ),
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
 * it, and their day so far.
 */
const mine = reads(PERMISSIONS.callView)
  .route({ summary: 'List your extensions on each PBX, with your queue status and day so far' })
  .input(z.object({}))
  .output(z.array(AgentToday))
  .handler(({ context: { tx, member } }) =>
    tx
      .select({ ...operatorColumns, accountName: integrationAccounts.name, ...today })
      .from(callOperators)
      .innerJoin(
        integrationAccounts,
        and(connectedAccount, eq(integrationAccounts.id, callOperators.accountId)),
      )
      .where(eq(callOperators.userId, member.userId))
      .orderBy(integrationAccounts.name),
  );

/**
 * Pauses or resumes the caller in their PBX's queues: a paused agent gets no queue calls. The
 * PBX is told first, outside the transaction, and its refusal changes nothing.
 */
const setStatus = writesWithCore(
  PERMISSIONS.callView,
  z.object({ accountId: z.string(), status: z.enum(['available', 'paused']) }),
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

    await pbxAction(
      pbxOf(call.open(found.account).account),
      'pauseUnpauseQueueAgent',
      z.unknown(),
      {
        operatetype: input.status === 'paused' ? 'pause' : 'unpause',
        interface: found.operator.extension,
      },
    ).catch(pbxFailed);

    return { operatorId: found.operator.id, account: found.account };
  },
)
  .route({
    summary: "Pause or resume yourself in a PBX's queues; while paused you get no queue calls",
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

    await signalCalls(tx, member.orgId);

    return { ...saved, accountName: fromCore.account.name };
  });

export const queueProcedures = { list, get };

export const agentProcedures = { mine, setStatus };

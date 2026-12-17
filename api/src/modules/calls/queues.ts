import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, desc, eq, getTableColumns, gt, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import type { Tx } from '#/db/client.ts';
import { callOperatorEvents, callOperators, callQueues, QueueLive } from '#/db/calls.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { reads } from '#/orpc.ts';
import { managesAll } from '../channels/access.ts';
import { queueColumns } from '../integrations/providers/call/lines.ts';
import { OperatorEvent } from './operators.ts';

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

/** How far back the queue board's status history goes. */
const HISTORY_HOURS = 24;

const { orgId: _orgId, ...eventColumns } = getTableColumns(callOperatorEvents);

/**
 * One queue, with its live board as the PBX last sent it, and its PBX's operator status changes
 * of the last day, newest first: who was free when, and why someone was paused.
 */
const get = reads(PERMISSIONS.callView)
  .route({
    summary:
      "Get one call queue with its live board as the PBX last sent it, and the last day's operator status changes",
  })
  .input(z.object({ id: z.string() }))
  .output(
    Queue.extend({
      live: QueueLive.nullable(),
      liveAt: z.date().nullable(),
      history: z.array(OperatorEvent),
    }),
  )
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

    const history = await tx
      .select(eventColumns)
      .from(callOperatorEvents)
      .where(
        and(
          eq(callOperatorEvents.accountId, row.accountId),
          gt(callOperatorEvents.createdAt, sql`now() - make_interval(hours => ${HISTORY_HOURS})`),
        ),
      )
      .orderBy(desc(callOperatorEvents.createdAt), desc(callOperatorEvents.id))
      .limit(500);

    return { ...row, history };
  });

export const queueProcedures = { list, get };

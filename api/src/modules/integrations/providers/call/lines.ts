import { and, type Column, eq, getTableColumns, inArray, ne, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { PLUGIN } from '#/config.ts';
import type { Tx } from '#/db/client.ts';
import {
  callOperatorEvents,
  callOperators,
  callQueues,
  type OPERATOR_STATUSES,
  type QueueLive,
} from '#/db/calls.ts';
import { sealSecret } from '../../secrets.ts';

// Before migration 0063, a queue without a statistics report held seven default zeroes.
const reported = (column: Column) =>
  sql<number | null>`case when ${callQueues.statsAt} is not null then ${column} end`;

const { orgId: _orgId, live: _live, ...columns } = getTableColumns(callQueues);

export const queueColumns = {
  ...columns,
  totalCalls: reported(callQueues.totalCalls),
  answeredCalls: reported(callQueues.answeredCalls),
  abandonedCalls: reported(callQueues.abandonedCalls),
  transferredCalls: reported(callQueues.transferredCalls),
  avgWait: reported(callQueues.avgWait),
  avgTalk: reported(callQueues.avgTalk),
  slaRate: reported(callQueues.slaRate),
};

/**
 * A PBX extension: the number the operator's phone signs in with (the SIP username), such as 3001.
 * The softphone puts it in a SIP address, so anything else, an email for one, breaks it.
 */
export const EXTENSION = /^\d{1,30}$/;

/**
 * A PBX's queues frontline follows and the members who answer it by extension, as connect and
 * the account's settings both take them.
 */
export const Lines = {
  queues: z
    .array(
      z.object({
        queue: z.string().trim().min(1).max(30),
        name: z.string().trim().max(100),
        /** The channel the queue's calls go to; none, the account's own channel. */
        channelId: z.string().min(1).nullish(),
      }),
    )
    .max(100),
  operators: z
    .array(
      z.object({
        userId: z.string().min(1),
        extension: z
          .string()
          .trim()
          .regex(EXTENSION, 'An extension is the PBX extension number, such as 3001'),
        /** The extension's SIP password, for the member's softphone. */
        sipPassword: z.string().min(1).max(200).optional(),
      }),
    )
    .max(500),
};

type Lines = { [K in keyof typeof Lines]: z.infer<(typeof Lines)[K]> };

/** Open softphones must drop revoked SIP credentials, even when no call is in progress. */
export const signalLines = (tx: Tx, orgId: string) =>
  tx.execute(
    sql`select core_live_signal(${orgId}, ${PLUGIN}, 'phone.lines'), core_live_signal(${orgId}, ${PLUGIN}, 'calls')`,
  );

/**
 * Makes the account's queues and operators these. Queues and operators not listed go; a kept
 * queue keeps its counters, and a kept operator its status and SIP password unless a new one is
 * given.
 */
export const saveLines = async (
  tx: Tx,
  orgId: string,
  accountId: string,
  { queues, operators }: { queues: Lines['queues']; operators?: Lines['operators'] },
) => {
  await signalLines(tx, orgId);
  await tx.delete(callQueues).where(
    and(
      eq(callQueues.accountId, accountId),
      notInArray(
        callQueues.queue,
        queues.map((queue) => queue.queue),
      ),
    ),
  );

  if (queues.length)
    await tx
      .insert(callQueues)
      .values(queues.map(({ queue, name }) => ({ queue, name, orgId: orgId, accountId })))
      .onConflictDoUpdate({
        target: [callQueues.orgId, callQueues.accountId, callQueues.queue],
        set: { name: sql`excluded.name` },
      });

  if (!operators) return;

  // An operator whose extension changed goes first, so the unique keys hold; one that stayed
  // keeps its status.
  await tx.delete(callOperators).where(
    and(
      eq(callOperators.accountId, accountId),
      sql`${callOperators.userId} || ' ' || ${callOperators.extension} <> all(array[${sql.join(
        operators.map((operator) => sql`${`${operator.userId} ${operator.extension}`}`),
        sql`, `,
      )}]::text[])`,
    ),
  );

  if (operators.length)
    await tx
      .insert(callOperators)
      .values(
        operators.map(({ sipPassword: _password, ...operator }) => ({
          ...operator,
          orgId: orgId,
          accountId,
        })),
      )
      .onConflictDoNothing();

  for (const { userId, extension, sipPassword } of operators)
    if (sipPassword)
      await tx
        .update(callOperators)
        .set({ sipSecret: sealSecret(orgId, { password: sipPassword }) })
        .where(
          and(
            eq(callOperators.accountId, accountId),
            eq(callOperators.userId, userId),
            eq(callOperators.extension, extension),
          ),
        );
};

type OperatorStatus = (typeof OPERATOR_STATUSES)[number];

/**
 * What a UCM queue agent's status means for its extension, by the status lowercased without
 * spaces. A status not listed changes nothing.
 */
const AGENT_STATUS: Record<string, OperatorStatus | undefined> = {
  paused: 'paused',
  idle: 'available',
  notinuse: 'available',
  inuse: 'available',
  busy: 'available',
  ringing: 'available',
  ringinuse: 'available',
  onhold: 'available',
  unavailable: 'unavailable',
  invalid: 'unavailable',
};

/** When the agent last paused; the UCM sends zeros, or nothing, for one who never has. */
export const pausedAtOf = (pausetime: string | null | undefined) =>
  pausetime && !/^[0\s:-]*$/.test(pausetime) ? pausetime : null;

/** By the agent's status alone: `pausedAt` is when they last paused, kept after they resume. */
const statusOf = (agent: z.infer<typeof QueueLive>['agents'][number]) =>
  AGENT_STATUS[agent.status.toLowerCase().replaceAll(/\s/g, '')];

type OperatorChange = Omit<typeof callOperatorEvents.$inferInsert, 'id' | 'orgId' | 'createdAt'>;

/** Adds operators' status changes to their history, which the queue board shows. */
export const logOperatorStatus = async (tx: Tx, orgId: string, changes: OperatorChange[]) => {
  if (changes.length > 0)
    await tx.insert(callOperatorEvents).values(changes.map((change) => ({ orgId, ...change })));
};

/**
 * Sets each operator of the account to what the PBX's live board says of its extension, so a
 * pause made on a desk phone or in the PBX shows in frontline too, and logs each change. A paused
 * operator stays paused while the board calls them unavailable: the PBX keeps the pause for when
 * their phone is back.
 */
export const followAgents = async (
  tx: Tx,
  account: { id: string; orgId: string },
  agents: z.infer<typeof QueueLive>['agents'],
) => {
  const byStatus = [...Map.groupBy(agents, statusOf)].filter(
    (entry): entry is [OperatorStatus, typeof agents] => entry[0] !== undefined,
  );

  const changed = await Promise.all(
    byStatus.map(([status, those]) =>
      tx
        .update(callOperators)
        .set({ status })
        .where(
          and(
            eq(callOperators.accountId, account.id),
            inArray(
              callOperators.extension,
              those.map((agent) => agent.extension),
            ),
            status === 'unavailable'
              ? eq(callOperators.status, 'available')
              : ne(callOperators.status, status),
          ),
        )
        .returning({
          accountId: callOperators.accountId,
          userId: callOperators.userId,
          extension: callOperators.extension,
          status: callOperators.status,
        }),
    ),
  );

  await logOperatorStatus(
    tx,
    account.orgId,
    changed.flat().map((operator) => ({ ...operator, cause: 'pbx' as const })),
  );
};

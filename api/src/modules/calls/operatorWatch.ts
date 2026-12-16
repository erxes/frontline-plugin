import { and, eq, inArray, sql } from 'drizzle-orm';
import { withOrg } from '#/db/client.ts';
import { callLegs, callOperatorEvents, callOperators, calls } from '#/db/calls.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { logger } from '#/logger.ts';
import { logOperatorStatus } from '../integrations/providers/call/lines.ts';
import { signalCalls } from '../integrations/providers/call/record.ts';
import { pauseInPbx } from './operators.ts';

/** How long a softphone may go without saying it is signed in before its member is paused. */
const OFFLINE_MINUTES = 2;

/** How far back the queue calls that rang out on an operator count. */
const RING_HOURS = 12;

/**
 * When the operator last paused: queue calls that rang out before it don't count, since they
 * have resumed since. While paused, the queue rings them for nothing.
 */
const pausedSince = sql`(
  select max(${callOperatorEvents.createdAt}) from ${callOperatorEvents}
  where ${callOperatorEvents.accountId} = ${callOperators.accountId}
    and ${callOperatorEvents.extension} = ${callOperators.extension}
    and ${callOperatorEvents.status} = 'paused'
)`;

/** Whether the call's queue rang the operator's extension, by its CDR legs. */
const rangThem = sql`exists (
  select 1 from ${callLegs} where ${callLegs.callId} = ${calls.id}
    and ${callLegs.cdr} ->> 'lastapp' = 'Queue'
    and ${callLegs.cdr} ->> 'dstchannel_ext' = ${callOperators.extension}
)`;

/**
 * Whether the operator's last two queue calls since they last paused rang out on them:
 * ended with nobody answering. A call someone else picked up while it rang them counts neither way.
 */
const rangOutTwice = sql<boolean>`(
  select count(*) = 2 and bool_and(rang.status <> 'answered') from (
    select ${calls.status} as status from ${calls}
    where ${calls.accountId} = ${callOperators.accountId}
      and ${calls.queue} is not null
      and ${calls.startedAt} > greatest(
        now() - make_interval(hours => ${RING_HOURS}),
        coalesce(${pausedSince}, '-infinity')
      )
      and ${calls.status} not in ('ringing', 'active')
      and (${calls.status} <> 'answered' or ${calls.extension} = ${callOperators.extension})
      and ${rangThem}
    order by ${calls.startedAt} desc limit 2
  ) as rang
)`;

/** Whether the operator's softphone has said nothing for `OFFLINE_MINUTES`. */
const offline = sql<boolean>`coalesce(
  ${callOperators.seenAt} < now() - make_interval(mins => ${OFFLINE_MINUTES}), false
)`;

/**
 * Pauses the organisation's available operators whose phones ring for nobody: their softphone
 * has been offline for 2 minutes, or their last two queue calls rang out on them. The PBX is told
 * first, outside the transaction; one it refuses is logged and tried again next run. The member
 * sees why in their softphone, and resumes there.
 */
export const watchOperators = async (orgId: string) => {
  const found = await withOrg(orgId, (tx) =>
    tx
      .select({
        id: callOperators.id,
        userId: callOperators.userId,
        extension: callOperators.extension,
        account: integrationAccounts,
        offline,
        rangOutTwice,
      })
      .from(callOperators)
      .innerJoin(
        integrationAccounts,
        and(
          connectedAccount,
          eq(integrationAccounts.id, callOperators.accountId),
          eq(integrationAccounts.provider, 'call'),
        ),
      )
      .where(and(eq(callOperators.status, 'available'), sql`(${offline} or ${rangOutTwice})`)),
  );

  const paused = await Promise.all(
    found.map(async (operator) => {
      try {
        await pauseInPbx(operator.account, operator.extension, true);

        return [{ ...operator, cause: operator.offline ? 'offline' : 'no_answer' } as const];
      } catch (error) {
        logger.warn(
          { err: error, orgId, accountId: operator.account.id, extension: operator.extension },
          'the PBX refused to pause an operator',
        );

        return [];
      }
    }),
  );

  const toPause = paused.flat();

  if (toPause.length === 0) return;

  await withOrg(orgId, async (tx) => {
    const ids = toPause.map((operator) => operator.id);

    const still = await tx
      .update(callOperators)
      .set({ status: 'paused' })
      .where(and(inArray(callOperators.id, ids), eq(callOperators.status, 'available')))
      .returning({ id: callOperators.id });

    const kept = new Set(still.map((row) => row.id));

    await logOperatorStatus(
      tx,
      orgId,
      toPause
        .filter((operator) => kept.has(operator.id))
        .map((operator) => ({
          accountId: operator.account.id,
          userId: operator.userId,
          extension: operator.extension,
          status: 'paused' as const,
          cause: operator.cause,
        })),
    );

    await signalCalls(tx, orgId);
  });
};

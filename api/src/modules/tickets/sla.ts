import { enqueueJob } from '@erxes/plugin-sdk';
import { and, eq, inArray, type Column, type SQL, isNotNull, isNull, sql } from 'drizzle-orm';
import { JOBS, TICKET_EVENTS } from '#/core.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { pipelines, pipelineStatuses, STATUS_TYPES, tickets } from '#/db/tickets.ts';
import { inOrder } from '../integrations/provider.ts';
import { publish, type TicketEvent } from './events.ts';

const now = sql`now()`;

/** One SLA clock: its columns, and what stamps each notice. */
const CLOCKS = [
  {
    key: 'firstResponse',
    name: 'first response',
    due: tickets.firstResponseDueAt,
    done: tickets.firstRespondedAt,
    warning: { stamp: tickets.firstResponseWarnedAt, set: { firstResponseWarnedAt: now } },
    breach: { stamp: tickets.firstResponseBreachedAt, set: { firstResponseBreachedAt: now } },
  },
  {
    key: 'resolution',
    name: 'resolution',
    due: tickets.resolutionDueAt,
    done: tickets.resolvedAt,
    warning: { stamp: tickets.resolutionWarnedAt, set: { resolutionWarnedAt: now } },
    breach: { stamp: tickets.resolutionBreachedAt, set: { resolutionBreachedAt: now } },
  },
] as const;

type Clock = (typeof CLOCKS)[number];

const ticketStage = sql<number>`(select ${pipelineStatuses.type} from ${pipelineStatuses} where ${pipelineStatuses.id} = ${tickets.statusId})`;

const active = and(
  eq(tickets.state, 'active'),
  sql`${ticketStage} < ${STATUS_TYPES.resolved}`,
  sql`(${pipelines.slaPolicy} ->> 'enabled')::boolean`,
);

/** Queue the exact thresholds. A stale delivery can only claim a currently due stamp. */
const schedule = async (tx: Tx, where: SQL) => {
  const rows = await tx
    .select({
      id: tickets.id,
      orgId: tickets.orgId,
      start: tickets.slaStartedAt,
      policy: pipelines.slaPolicy,
      firstResponse:
        sql<Date | null>`case when ${tickets.firstRespondedAt} is null and ${tickets.firstResponseBreachedAt} is null then ${tickets.firstResponseDueAt} end`.mapWith(
          tickets.firstResponseDueAt,
        ),
      resolution:
        sql<Date | null>`case when ${tickets.resolvedAt} is null and ${tickets.resolutionBreachedAt} is null then ${tickets.resolutionDueAt} end`.mapWith(
          tickets.resolutionDueAt,
        ),
    })
    .from(tickets)
    .innerJoin(pipelines, eq(pipelines.id, tickets.pipelineId))
    .where(
      and(
        where,
        active,
        sql`(${tickets.firstResponseDueAt} is not null or ${tickets.resolutionDueAt} is not null)`,
      ),
    );

  const jobs = rows.flatMap((row) =>
    CLOCKS.flatMap(({ key }) => {
      const due = row[key];

      if (!due) return [];
      const lead = row.policy?.warnBeforeMinutes;
      const times = lead ? [new Date(due.getTime() - lead * 60_000), due] : [due];

      return times.map((runAt) => ({
        orgId: row.orgId,
        name: JOBS.sla.name,
        payload: { ticketId: row.id },
        runAt,
        dedupeKey: `sla:${row.id}:${row.start?.getTime()}:${key}:${runAt.getTime()}`,
      }));
    }),
  );

  await inOrder(jobs, (job) => enqueueJob(tx, job));
};

const reset = (stamp: Column, fresh: SQL) => sql`case when not ${fresh} then ${stamp} end`;

/** A transfer or a reopen starts a new resolution cycle. An answered ticket stays answered on reopen. */
export const refreshSla = async (
  tx: Tx,
  where: SQL,
  before: { id: string; stage: number; pipelineId: string }[] | 'create' = [],
  target?: string,
) => {
  const previous = before === 'create' ? [] : before;

  const transfers = previous
    .filter((row) => target && row.pipelineId !== target)
    .map((row) => row.id);

  const closed = previous.filter((row) => row.stage >= STATUS_TYPES.resolved).map((row) => row.id);

  const wasNew =
    before === 'create'
      ? sql`true`
      : inArray(
          tickets.id,
          previous.filter((row) => row.stage === STATUS_TYPES.new).map((row) => row.id),
        );

  const transfer = inArray(tickets.id, transfers);
  const restart = sql`(${transfer} or (${inArray(tickets.id, closed)} and ${ticketStage} < ${STATUS_TYPES.resolved}))`;
  const start = sql`case when ${restart} then now() else coalesce(${tickets.slaStartedAt}, ${tickets.createdAt}) end`;
  const response = sql`(${transfer} or (${restart} and ${tickets.firstRespondedAt} is null))`;

  const due = (clock: Clock, fresh: SQL, minutes: string) => sql`case
    when not ${fresh} and (${clock.done} is not null or ${clock.breach.stamp} is not null
      or ${clock.due} <= now() or ${ticketStage} = ${STATUS_TYPES.cancelled}) then ${clock.due}
    else ${start} + (
      select make_interval(mins => (rule ->> ${minutes})::int)
      from jsonb_array_elements(${pipelines.slaPolicy} -> 'rules') as rule
      where (${pipelines.slaPolicy} ->> 'enabled')::boolean and (rule ->> 'priority')::int = ${tickets.priority}
    ) end`;

  const first = due(CLOCKS[0], response, 'firstResponseMinutes');
  const resolution = due(CLOCKS[1], restart, 'resolutionMinutes');

  const warned = (clock: Clock, fresh: SQL, deadline: SQL) =>
    reset(clock.warning.stamp, sql`(${fresh} or ${clock.due} is distinct from ${deadline})`);

  await tx
    .update(tickets)
    .set({
      slaStartedAt: start,
      firstResponseDueAt: first,
      resolutionDueAt: resolution,
      firstResponseWarnedAt: warned(CLOCKS[0], response, first),
      firstResponseBreachedAt: reset(tickets.firstResponseBreachedAt, response),
      resolutionWarnedAt: warned(CLOCKS[1], restart, resolution),
      resolutionBreachedAt: reset(tickets.resolutionBreachedAt, restart),
      firstRespondedAt: sql`case
      when ${ticketStage} in (4,5) then coalesce(${reset(tickets.firstRespondedAt, response)},now())
      when ${wasNew} and ${ticketStage} in (2,3) then coalesce(${tickets.firstRespondedAt}, now())
      else ${reset(tickets.firstRespondedAt, response)} end`,
      resolvedAt: sql`case when ${ticketStage} in (4,5) then coalesce(${reset(tickets.resolvedAt, restart)},now()) end`,
    })
    .from(pipelines)
    .where(and(eq(pipelines.id, tickets.pipelineId), where));
  await schedule(tx, where);
};

/** Told first a while before a clock runs out, then once it has. */
const STAGES = ['warning', 'breach'] as const;

type Stage = (typeof STAGES)[number];

const warnBefore = sql`make_interval(mins => (${pipelines.slaPolicy} ->> 'warnBeforeMinutes')::int)`;

/**
 * Stamps the running `clock` of active tickets that reached `stage` and haven't been told of it,
 * and returns them: the warning once the pipeline's `warnBeforeMinutes` before the due time, the
 * breach once it passed.
 */
const reach = (tx: Tx, clock: Clock, stage: Stage, ticketId?: string) => {
  const reached =
    stage === 'warning'
      ? sql`${pipelines.slaPolicy} ->> 'warnBeforeMinutes' is not null
          and now() >= ${clock.due} - ${warnBefore} and now() < ${clock.due}`
      : sql`now() >= ${clock.due}`;

  return tx
    .update(tickets)
    .set(clock[stage].set)
    .from(pipelines)
    .where(
      and(
        eq(pipelines.id, tickets.pipelineId),
        active,
        ticketId ? eq(tickets.id, ticketId) : undefined,
        isNotNull(clock.due),
        isNull(clock.done),
        // A clock past its breach warns no more; the partial index on its due time says so too.
        isNull(clock.breach.stamp),
        isNull(clock[stage].stamp),
        reached,
      ),
    )
    .returning({
      id: tickets.id,
      name: tickets.name,
      assigneeId: tickets.assigneeId,
      assignedMemberIds: tickets.assignedMemberIds,
      customerId: tickets.customerId,
      due: clock.due,
      cycle: tickets.slaStartedAt,
    });
};

const EVENTS = { warning: TICKET_EVENTS.slaWarning, breach: TICKET_EVENTS.slaBreached };

/** One notice: on the ticket's timeline and in its assignees' inboxes. */
const notice = async (
  tx: Tx,
  clock: Clock,
  stage: Stage,
  ticketId?: string,
): Promise<TicketEvent[]> =>
  (await reach(tx, clock, stage, ticketId)).map((row) => {
    const summary = `The ${clock.name} of ${row.name} is ${stage === 'warning' ? 'due soon' : 'overdue'}`;

    return {
      ticketId: row.id,
      type: EVENTS[stage].type,
      summary,
      payload: {
        clock: clock.key,
        cycle: row.cycle?.toISOString() ?? null,
        dueAt: row.due?.toISOString() ?? null,
      },
      customerId: row.customerId,
      notify: {
        userIds: [row.assigneeId, ...row.assignedMemberIds].filter((id) => id !== null),
        title: summary,
      },
    };
  });

/**
 * The SLA check core runs every five minutes for each organisation (`JOBS.sla`): tells a
 * ticket's assignees once a clock is about to run out and once it has, on the ticket's timeline.
 * Each notice is stamped in the transaction that publishes it, so a rerun sends nothing twice.
 */
export const checkSla = (orgId: string, ticketId?: string) =>
  withOrg(orgId, async (tx) => {
    const stages = CLOCKS.flatMap((clock) => STAGES.map((stage) => ({ clock, stage })));

    const events = (
      await inOrder(stages, ({ clock, stage }) => notice(tx, clock, stage, ticketId))
    ).flat();

    await publish(tx, { orgId, userId: null }, events);

    if (events.length)
      await tx.execute(sql`select core_live_signal(${orgId}, 'frontline', 'tickets')`);

    return { notified: events.length };
  });

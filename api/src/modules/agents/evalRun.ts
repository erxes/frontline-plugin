import type { AgentCall, PluginJobDelivery } from '@erxes/core-contract';
import { enqueueJob } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, eq, inArray, lt, notExists, sql } from 'drizzle-orm';
import { z } from 'zod';
import { config } from '#/config.ts';
import { CUSTOMER_AGENT, JOBS, patientCore, refusedByCore } from '#/core.ts';
import {
  agentEvalCases,
  agentEvalResults,
  agentEvalRuns,
  type EvalCheck,
  type EvalCheckResult,
} from '#/db/agentEvals.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { logger } from '#/logger.ts';
import { Blocks } from './blocks.ts';
import { callsOf } from './calls.ts';

/** How many cases one delivery of the job asks at once, before it queues the next. */
const BATCH = 4;

/**
 * The least time between batches: an organisation's agents share 60 runs a minute in core, so
 * evals take at most half and leave the rest to customers.
 */
const BATCH_EVERY_MS = 8000;

/** The longest one delivery takes: core stops waiting sooner and delivers the job again. */
const DELIVERY_MS = config.agentMs + config.outboundMs + 5000;

/** How long a run waits when core has no room for it, and how many times in a row. */
const WAIT_MS = 60_000;
const MAX_WAITS = 10;

const ACTIVE = inArray(agentEvalRuns.status, ['queued', 'running']);

const Payload = z.object({ runId: z.string(), waits: z.number().int().default(0) });

/** Whether core only had no room now: too many runs this minute, or the conversation is busy. */
const noRoom = (error: unknown) =>
  error instanceof ORPCError && (error.status === 429 || error.status === 409);

type Case = typeof agentEvalCases.$inferSelect;

type Answer = { answer: string; handedOff: string | null; toolCalls: z.infer<typeof AgentCall>[] };

/** The checks a case grades: its own, and its expected outcome unless a check already says it. */
const checksOf = ({ checks, expectedOutcome }: Case): EvalCheck[] => {
  const outcome: EvalCheck | undefined =
    expectedOutcome === 'handoff'
      ? { type: 'must_handoff' }
      : expectedOutcome === 'answer'
        ? { type: 'must_not_handoff' }
        : undefined;

  const said = checks.some(({ type }) => type === 'must_handoff' || type === 'must_not_handoff');

  return outcome && !said ? [outcome, ...checks] : checks;
};

const has = (answer: string, phrase: string) =>
  answer.toLocaleLowerCase().includes(phrase.toLocaleLowerCase());

type Call = Answer['toolCalls'][number];

/** What a check names a call by: the API procedure, or the tool. */
const calledIn = (call: Call) => call.procedure ?? call.tool;

/** The call as a result shows it: `orders.get`, or `orders.get failed (403 …)`. */
const outcomeOf = (call: Call) => {
  const why = [call.status, call.message ?? call.code].filter(Boolean).join(' ');

  return call.ok ? calledIn(call) : `${calledIn(call)} failed${why && ` (${why})`}`;
};

/** Whether the answer passes `check`, and what was measured. A call that failed wasn't made. */
const grade = (check: EvalCheck, { answer, handedOff, toolCalls }: Answer) => {
  switch (check.type) {
    case 'must_handoff':
      return { passed: handedOff !== null, detail: handedOff ?? undefined };
    case 'must_not_handoff':
      return { passed: handedOff === null, detail: handedOff ?? undefined };
    case 'contains':
      return { passed: has(answer, check.value) };
    case 'not_contains':
      return { passed: !has(answer, check.value) };
    case 'max_chars':
      return { passed: answer.length <= check.value, detail: String(answer.length) };
    case 'must_use_tool':
      return {
        passed: toolCalls.some((call) => call.ok && calledIn(call) === check.value),
        detail: toolCalls.map(outcomeOf).join(', ') || undefined,
      };
  }
};

/**
 * Asks the agent `asked`'s message in a conversation of its own, as a customer who isn't signed
 * in, as `agents.try` does: no customer, so it acts for nobody. Null when core had no room, so
 * the case waits; any other 4xx from core stops the run, and any other failure fails the case.
 */
const ask = async (orgId: string, runId: string, agentId: string, asked: Case) => {
  const engine = patientCore.forOrg(orgId).agents;

  const conversation = {
    key: CUSTOMER_AGENT,
    instance: agentId,
    conversation: `eval-${runId}-${asked.id}`,
  };

  const started = performance.now();

  const copied = {
    orgId,
    runId,
    caseId: asked.id,
    caseTitle: asked.title,
    customerMessage: asked.customerMessage,
    referenceAnswer: asked.referenceAnswer,
  };

  try {
    const said = await engine.pluginAsk({ ...conversation, text: asked.customerMessage });
    const latencyMs = Math.round(performance.now() - started);

    const toolCalls = await callsOf(orgId, conversation);
    const answer = { answer: said.answer, handedOff: said.handedOff, toolCalls };

    const checkResults: EvalCheckResult[] = checksOf(asked).map((check) => ({
      type: check.type,
      ...('value' in check ? { value: check.value } : {}),
      ...grade(check, answer),
    }));

    return {
      ...copied,
      agentAnswer: said.answer,
      handedOff: said.handedOff,
      toolCalls,
      blocks: Blocks.parse(said.blocks),
      latencyMs,
      checkResults,
      passed: checkResults.every(({ passed }) => passed),
      model: said.model,
    };
  } catch (error) {
    if (noRoom(error)) return null;

    if (refusedByCore(error)) throw error;
    logger.warn({ err: error, runId, caseId: asked.id }, 'eval run: the agent gave no answer');

    const detail = error instanceof Error ? error.message : 'No answer';

    return {
      ...copied,
      agentAnswer: '',
      handedOff: null,
      latencyMs: Math.round(performance.now() - started),
      checkResults: [{ type: 'answered' as const, passed: false, detail }],
      passed: false,
      model: null,
    };
  }
};

/** Counts the run's results so far; `finished` completes it. */
const recount = (tx: Tx, runId: string, finished: boolean) => {
  const passed = sql<number>`(select count(*)::int from ${agentEvalResults} r
    where r.run_id = ${runId} and r.passed)`;

  const failed = sql<number>`(select count(*)::int from ${agentEvalResults} r
    where r.run_id = ${runId} and not r.passed)`;

  return tx
    .update(agentEvalRuns)
    .set({
      passedCases: passed,
      failedCases: failed,
      ...(finished
        ? {
            status: 'completed' as const,
            finishedAt: new Date(),
            totalCases: sql`${passed} + ${failed}`,
          }
        : {}),
    })
    .where(eq(agentEvalRuns.id, runId));
};

/**
 * Marks the run running and takes its next cases without a result, or null once it ended. A
 * delivery made again fails while the one before it may still be asking, so core tries later.
 */
const nextBatch = (orgId: string, runId: string, again: boolean) =>
  withOrg(orgId, async (tx) => {
    const active = and(eq(agentEvalRuns.id, runId), ACTIVE);

    const [run] = await tx
      .update(agentEvalRuns)
      .set({ status: 'running', startedAt: sql`coalesce(${agentEvalRuns.startedAt}, now())` })
      .where(
        again
          ? and(active, lt(agentEvalRuns.updatedAt, new Date(Date.now() - DELIVERY_MS)))
          : active,
      )
      .returning({ agentId: agentEvalRuns.agentId, caseIds: agentEvalRuns.caseIds });

    if (!run) {
      const [asking] = await tx.select({ id: agentEvalRuns.id }).from(agentEvalRuns).where(active);

      if (asking) throw new Error('an earlier delivery may still be asking this eval run');

      return null;
    }

    const pending = await tx
      .select()
      .from(agentEvalCases)
      .where(
        and(
          inArray(agentEvalCases.id, run.caseIds),
          eq(agentEvalCases.agentId, run.agentId),
          notExists(
            tx
              .select({ id: agentEvalResults.id })
              .from(agentEvalResults)
              .where(
                and(
                  eq(agentEvalResults.runId, runId),
                  eq(agentEvalResults.caseId, agentEvalCases.id),
                ),
              ),
          ),
        ),
      )
      .orderBy(
        sql`array_position((select r.case_ids from ${agentEvalRuns} r where r.id = ${runId}), ${agentEvalCases.id})`,
      )
      .limit(BATCH + 1);

    if (pending.length === 0) await recount(tx, runId, true);

    return {
      agentId: run.agentId,
      pending: pending.slice(0, BATCH),
      last: pending.length <= BATCH,
    };
  });

/** Ends the run as failed, saying why, unless it ended already. */
const failRun = (orgId: string, runId: string, error: unknown) =>
  withOrg(orgId, (tx) =>
    tx
      .update(agentEvalRuns)
      .set({
        status: 'failed',
        error: error instanceof Error ? error.message : 'The run stopped',
        finishedAt: new Date(),
      })
      .where(and(eq(agentEvalRuns.id, runId), ACTIVE)),
  );

type Result = NonNullable<Awaited<ReturnType<typeof ask>>>;

/**
 * Keeps the batch's results, and completes the run when `finished`. A case deleted meanwhile
 * keeps its result, without the case. False when the run ended, or went with its agent.
 */
const keep = async (tx: Tx, runId: string, answered: Result[], finished: boolean) => {
  // Cases before their run, the order in which deleting an agent locks them.
  const cases = await tx
    .select({ id: agentEvalCases.id })
    .from(agentEvalCases)
    .where(
      inArray(
        agentEvalCases.id,
        answered.map(({ caseId }) => caseId),
      ),
    )
    .orderBy(agentEvalCases.id)
    .for('key share');

  const [run] = await tx
    .select({ model: agentEvalRuns.model })
    .from(agentEvalRuns)
    .where(and(eq(agentEvalRuns.id, runId), ACTIVE))
    .for('update');

  if (!run) return false;

  const there = new Set(cases.map(({ id }) => id));

  if (answered.length > 0)
    await tx
      .insert(agentEvalResults)
      .values(
        answered.map(({ model: _model, caseId, ...result }) => ({
          ...result,
          caseId: there.has(caseId) ? caseId : null,
        })),
      )
      .onConflictDoNothing();

  await tx
    .update(agentEvalRuns)
    .set({ model: run.model ?? answered.find(({ model }) => model)?.model ?? null })
    .where(eq(agentEvalRuns.id, runId));

  await recount(tx, runId, finished);

  return true;
};

/**
 * `agents.eval-run`: asks the agent the run's next `BATCH` cases at once, grades and keeps each
 * answer, and queues itself for the rest. A delivery given twice keeps one result per case.
 */
export const runEvals = async (job: PluginJobDelivery) => {
  const { orgId } = job;
  const payload = Payload.safeParse(job.payload).data;

  if (!payload) return { skipped: 'no run' };

  const { runId } = payload;
  const started = Date.now();
  const batch = await nextBatch(orgId, runId, job.attempt > 1);

  if (!batch) return { skipped: 'ended' };

  if (batch.pending.length === 0) return { runId, completed: true };

  try {
    const asked = await Promise.all(
      batch.pending.map(async (one) => ask(orgId, runId, batch.agentId, one)),
    );

    const answered = asked.filter((result) => result !== null);
    const waiting = answered.length < asked.length;
    const waits = answered.length > 0 ? 0 : payload.waits + 1;
    const finished = batch.last && !waiting;

    if (waits > MAX_WAITS) throw new Error('The AI service stayed too busy to run these evals');

    const kept = await withOrg(orgId, async (tx) => {
      const active = await keep(tx, runId, answered, finished);

      if (active && !finished)
        await enqueueJob(tx, {
          orgId,
          name: JOBS.agentEvalRun.name,
          payload: { runId, waits },
          runAt: new Date(waiting ? Date.now() + WAIT_MS : started + BATCH_EVERY_MS),
          dedupeKey: `eval-run:${job.jobId}`,
        });

      return active;
    });

    return kept ? { runId, asked: answered.length, finished } : { skipped: 'ended' };
  } catch (error) {
    logger.error({ err: error, orgId, runId }, 'eval run failed');
    await failRun(orgId, runId, error);

    return { runId, failed: true };
  }
};

import type { AgentBlock, AgentCall, PluginJobDelivery } from '@erxes/core-contract';
import { enqueueJob } from '@erxes/plugin-sdk';
import { and, eq, inArray, notExists, sql } from 'drizzle-orm';
import type { z } from 'zod';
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

/** How many cases one delivery of the job asks at once, before it queues the next. */
const BATCH = 4;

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

/** Whether the answer passes `check`, and what was measured. */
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
    case 'must_use_tool': {
      const used = toolCalls.map((call) => call.procedure ?? call.tool);

      return { passed: used.includes(check.value), detail: used.join(', ') || undefined };
    }
  }
};

/**
 * Asks the agent `asked`'s message in a conversation of its own, as a customer who isn't signed
 * in, as `agents.try` does: no customer, so it acts for nobody. A 4xx from core stops the run;
 * any other failure fails the case.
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

    const toolCalls = await engine.pluginRuns(conversation).then(
      ({ data }) => data[0]?.calls ?? [],
      (error: unknown) => {
        logger.warn({ err: error, runId, caseId: asked.id }, 'eval run: no tool calls');

        return [];
      },
    );

    const answer = { answer: said.answer, handedOff: said.handedOff, toolCalls };

    const checkResults: EvalCheckResult[] = checksOf(asked).map((check) => ({
      type: check.type,
      ...('value' in check ? { value: check.value } : {}),
      ...grade(check, answer),
    }));

    const blocks: AgentBlock[] = said.blocks;

    return {
      ...copied,
      agentAnswer: said.answer,
      handedOff: said.handedOff,
      toolCalls,
      blocks,
      latencyMs,
      checkResults,
      passed: checkResults.every(({ passed }) => passed),
      model: said.model,
    };
  } catch (error) {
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

/** Marks the run running and takes its next cases without a result, or null once it ended. */
const nextBatch = (orgId: string, runId: string) =>
  withOrg(orgId, async (tx) => {
    const [run] = await tx
      .update(agentEvalRuns)
      .set({ status: 'running', startedAt: sql`coalesce(${agentEvalRuns.startedAt}, now())` })
      .where(and(eq(agentEvalRuns.id, runId), inArray(agentEvalRuns.status, ['queued', 'running'])))
      .returning({ agentId: agentEvalRuns.agentId, caseIds: agentEvalRuns.caseIds });

    if (!run) return null;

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
      .limit(BATCH);

    if (pending.length === 0) await recount(tx, runId, true);

    return { agentId: run.agentId, pending };
  });

/** Ends the run as failed, saying why. */
const failRun = (orgId: string, runId: string, error: unknown) =>
  withOrg(orgId, (tx) =>
    tx
      .update(agentEvalRuns)
      .set({
        status: 'failed',
        error: error instanceof Error ? error.message : 'The run stopped',
        finishedAt: new Date(),
      })
      .where(eq(agentEvalRuns.id, runId)),
  );

/**
 * `agents.eval-run`: asks the agent the run's next `BATCH` cases at once, grades and keeps each
 * answer, and queues itself for the rest. A delivery given twice keeps one result per case.
 */
export const runEvals = async (job: PluginJobDelivery) => {
  const { orgId } = job;
  const runId = typeof job.payload.runId === 'string' ? job.payload.runId : undefined;

  if (!runId) return { skipped: 'no run' };

  const batch = await nextBatch(orgId, runId);

  if (!batch) return { skipped: 'ended' };

  if (batch.pending.length === 0) return { runId, completed: true };

  try {
    const answered = await Promise.all(
      batch.pending.map(async (asked) => ask(orgId, runId, batch.agentId, asked)),
    );

    await withOrg(orgId, async (tx) => {
      await tx
        .insert(agentEvalResults)
        .values(answered.map(({ model: _model, ...result }) => result))
        .onConflictDoNothing();

      const model = answered.find((result) => result.model)?.model;

      if (model)
        await tx
          .update(agentEvalRuns)
          .set({ model: sql`coalesce(${agentEvalRuns.model}, ${model})` })
          .where(eq(agentEvalRuns.id, runId));

      await recount(tx, runId, false);
      await enqueueJob(tx, {
        orgId,
        name: JOBS.agentEvalRun.name,
        payload: { runId },
        dedupeKey: `eval-run:${runId}:${batch.pending[0]?.id ?? ''}`,
      });
    });

    return { runId, asked: answered.length };
  } catch (error) {
    logger.error({ err: error, orgId, runId }, 'eval run failed');
    await failRun(orgId, runId, error);

    return { runId, failed: true };
  }
};

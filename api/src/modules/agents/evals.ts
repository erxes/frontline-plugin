import { AgentBlock, AgentCall } from '@erxes/core-contract';
import { enqueueJob, type PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, asc, count, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { JOBS } from '#/core.ts';
import { agents } from '#/db/agents.ts';
import type { EVAL_RUN_STATUSES } from '#/db/agentEvals.ts';
import {
  agentEvalCases,
  agentEvalResults,
  agentEvalRuns,
  EVAL_OUTCOMES,
  EvalCheck,
  EvalCheckResult,
} from '#/db/agentEvals.ts';
import type { Tx } from '#/db/client.ts';
import { reads, writes } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { scrub } from './scrub.ts';

/** The most eval cases one agent keeps; a run asks them all. */
const MAX_CASES = 200;

/** How many runs the list shows, the latest first. */
const RUNS_SHOWN = 20;

/** As long as a message `agents.try` takes, scrubbed however it comes. */
const Text = z.string().trim().min(1).max(10_000).overwrite(scrub);

/** What a member writes or a mined conversation gives: a case without its agent. */
export const CaseFields = z.object({
  sourceConversationId: z.string().max(100).nullable(),
  title: z.string().trim().min(1).max(200).overwrite(scrub),
  customerMessage: Text,
  referenceAnswer: Text.nullable(),
  expectedOutcome: z.enum(EVAL_OUTCOMES),
  checks: z.array(EvalCheck).max(20),
});

/** A new case: the title and message, the rest as the table defaults them. */
const NewCase = CaseFields.partial({
  sourceConversationId: true,
  referenceAnswer: true,
  expectedOutcome: true,
  checks: true,
});

const { orgId: _caseOrg, ...caseColumns } = getTableColumns(agentEvalCases);

const EvalCase = createSelectSchema(agentEvalCases)
  .omit({ orgId: true })
  .extend({ checks: z.array(EvalCheck) });

const { orgId: _runOrg, caseIds: _caseIds, ...storedRun } = getTableColumns(agentEvalRuns);

const active = inArray(agentEvalRuns.status, ['queued', 'running']);

/** A run that changed nothing for half an hour has lost its job, and a new one may start. */
const stalled = sql`(${active} and ${agentEvalRuns.updatedAt} < now() - interval '30 minutes')`;

const STALLED_ERROR = 'It stopped answering';

/** A run as members read it: one that stalled reads as failed before the next run marks it so. */
const runColumns = {
  ...storedRun,
  status: sql<
    (typeof EVAL_RUN_STATUSES)[number]
  >`case when ${stalled} then 'failed' else ${agentEvalRuns.status} end`,
  error: sql<
    string | null
  >`case when ${stalled} then ${STALLED_ERROR} else ${agentEvalRuns.error} end`,
};

const EvalRun = createSelectSchema(agentEvalRuns).omit({ orgId: true, caseIds: true });

const { orgId: _resultOrg, ...resultColumns } = getTableColumns(agentEvalResults);

const EvalResult = createSelectSchema(agentEvalResults)
  .omit({ orgId: true })
  .extend({
    blocks: z.array(AgentBlock),
    toolCalls: z.array(AgentCall),
    checkResults: z.array(EvalCheckResult),
  });

/** The agent, locked so two changes to its evals go one after the other, or NOT_FOUND. */
const lockAgent = async (tx: Tx, id: string) => {
  const [agent] = await tx
    .select({ id: agents.id })
    .from(agents)
    .where(eq(agents.id, id))
    .for('update');

  if (!agent) throw new ORPCError('NOT_FOUND', { message: 'No such agent' });
};

/**
 * Adds `cases` to the agent's evals; a conversation it already has adds nothing. The cases
 * added, or BAD_REQUEST past `MAX_CASES`.
 */
export const insertCases = async (
  tx: Tx,
  member: PluginMember,
  agentId: string,
  cases: z.output<typeof NewCase>[],
) => {
  await lockAgent(tx, agentId);

  const [kept] = await tx
    .select({ total: count() })
    .from(agentEvalCases)
    .where(eq(agentEvalCases.agentId, agentId));

  if ((kept?.total ?? 0) + cases.length > MAX_CASES)
    throw new ORPCError('BAD_REQUEST', {
      message: `An agent keeps at most ${MAX_CASES} eval cases`,
    });

  return tx
    .insert(agentEvalCases)
    .values(
      cases.map((one) => ({ ...one, agentId, orgId: member.orgId, createdBy: member.userId })),
    )
    .onConflictDoNothing()
    .returning(caseColumns);
};

const caseById = async (tx: Tx, id: string) => {
  const [found] = await tx
    .select(caseColumns)
    .from(agentEvalCases)
    .where(eq(agentEvalCases.id, id));

  if (!found) throw new ORPCError('NOT_FOUND', { message: 'No such eval case' });

  return found;
};

const listCases = reads(PERMISSIONS.integrationManage)
  .route({ summary: "List a customer agent's eval cases, newest first" })
  .input(z.object({ agentId: z.string() }))
  .output(z.array(EvalCase))
  .handler(({ input, context: { tx } }) =>
    tx
      .select(caseColumns)
      .from(agentEvalCases)
      .where(eq(agentEvalCases.agentId, input.agentId))
      .orderBy(desc(agentEvalCases.createdAt), desc(agentEvalCases.id)),
  );

const createCases = writes(PERMISSIONS.integrationManage)
  .route({
    summary: 'Add eval cases to a customer agent; a conversation it already has adds nothing',
  })
  .input(z.object({ agentId: z.string(), cases: z.array(NewCase).min(1).max(50) }))
  .output(z.array(EvalCase))
  .handler(({ input, context: { tx, member } }) =>
    insertCases(tx, member, input.agentId, input.cases),
  );

const updateCase = writes(PERMISSIONS.integrationManage)
  .route({ summary: "Change an eval case's title, message, reference answer, outcome or checks" })
  .input(CaseFields.omit({ sourceConversationId: true }).partial().extend({ id: z.string() }))
  .output(EvalCase)
  .handler(async ({ input: { id, ...change }, context: { tx } }) => {
    await caseById(tx, id);
    await tx.update(agentEvalCases).set(change).where(eq(agentEvalCases.id, id));

    return caseById(tx, id);
  });

const deleteCase = writes(PERMISSIONS.integrationManage)
  .route({ summary: 'Delete an eval case; past results keep what it asked' })
  .input(z.object({ id: z.string() }))
  .output(z.object({ id: z.string() }))
  .handler(async ({ input, context: { tx } }) => {
    await caseById(tx, input.id);
    await tx.delete(agentEvalCases).where(eq(agentEvalCases.id, input.id));

    return { id: input.id };
  });

/** Fails the agent's runs that stopped moving, and refuses while one still runs. */
const assertIdle = async (tx: Tx, agentId: string) => {
  const theirs = eq(agentEvalRuns.agentId, agentId);

  await tx
    .update(agentEvalRuns)
    .set({ status: 'failed', error: STALLED_ERROR, finishedAt: new Date() })
    .where(and(theirs, stalled));

  const [running] = await tx
    .select({ id: agentEvalRuns.id })
    .from(agentEvalRuns)
    .where(and(theirs, active));

  if (running) throw new ORPCError('CONFLICT', { message: 'A run of these evals is under way' });
};

/** Queues a run of the agent's cases, or of `caseIds`, for the `agents.eval-run` job. */
const startRun = writes(PERMISSIONS.integrationManage)
  .route({ summary: "Run a customer agent's eval cases in the background" })
  .input(
    z.object({
      agentId: z.string(),
      caseIds: z.array(z.string()).min(1).max(MAX_CASES).optional(),
    }),
  )
  .output(EvalRun)
  .handler(async ({ input: { agentId, caseIds }, context: { tx, member } }) => {
    await lockAgent(tx, agentId);
    await assertIdle(tx, agentId);

    const cases = await tx
      .select({ id: agentEvalCases.id })
      .from(agentEvalCases)
      .where(
        and(
          eq(agentEvalCases.agentId, agentId),
          caseIds ? inArray(agentEvalCases.id, caseIds) : undefined,
        ),
      )
      .orderBy(asc(agentEvalCases.createdAt), asc(agentEvalCases.id));

    if (cases.length === 0)
      throw new ORPCError('BAD_REQUEST', { message: 'Add an eval case first' });

    const [run] = await tx
      .insert(agentEvalRuns)
      .values({
        orgId: member.orgId,
        agentId,
        caseIds: cases.map(({ id }) => id),
        totalCases: cases.length,
        createdBy: member.userId,
      })
      .returning(runColumns);

    if (!run) throw new ORPCError('INTERNAL_SERVER_ERROR');

    await enqueueJob(tx, {
      orgId: member.orgId,
      name: JOBS.agentEvalRun.name,
      payload: { runId: run.id },
      dedupeKey: `eval-run:${run.id}`,
    });

    return run;
  });

const listRuns = reads(PERMISSIONS.integrationManage)
  .route({ summary: `List a customer agent's latest ${RUNS_SHOWN} eval runs, newest first` })
  .input(z.object({ agentId: z.string() }))
  .output(z.array(EvalRun))
  .handler(({ input, context: { tx } }) =>
    tx
      .select(runColumns)
      .from(agentEvalRuns)
      .where(eq(agentEvalRuns.agentId, input.agentId))
      .orderBy(desc(agentEvalRuns.createdAt), desc(agentEvalRuns.id))
      .limit(RUNS_SHOWN),
  );

const getRun = reads(PERMISSIONS.integrationManage)
  .route({ summary: 'Get an eval run with how the agent did on each case, failures first' })
  .input(z.object({ id: z.string() }))
  .output(EvalRun.extend({ results: z.array(EvalResult) }))
  .handler(async ({ input, context: { tx } }) => {
    const [run] = await tx
      .select(runColumns)
      .from(agentEvalRuns)
      .where(eq(agentEvalRuns.id, input.id));

    if (!run) throw new ORPCError('NOT_FOUND', { message: 'No such eval run' });

    const results = await tx
      .select(resultColumns)
      .from(agentEvalResults)
      .where(eq(agentEvalResults.runId, input.id))
      .orderBy(
        asc(agentEvalResults.passed),
        asc(agentEvalResults.createdAt),
        asc(agentEvalResults.id),
      );

    return { ...run, results };
  });

export const evalProcedures = {
  listCases,
  createCases,
  updateCase,
  deleteCase,
  startRun,
  listRuns,
  getRun,
};

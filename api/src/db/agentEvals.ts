import type { AgentBlock, AgentCall } from '@erxes/core-contract';
import { sql } from 'drizzle-orm';
import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { agents } from './agents.ts';
import { id, stamps, table } from './table.ts';

/** What an eval case expects of the agent: an answer, a handoff to a person, or either. */
export const EVAL_OUTCOMES = ['answer', 'handoff', 'any'] as const;

export const EVAL_RUN_STATUSES = ['queued', 'running', 'completed', 'failed'] as const;

const Phrase = z.string().trim().min(1).max(200);

/**
 * One pass-or-fail check of an agent's answer: it hands off or doesn't, says or never says a
 * phrase (ignoring case), stays within `value` characters, or calls a tool, matched by the API
 * procedure or the tool's name.
 */
export const EvalCheck = z.discriminatedUnion('type', [
  z.object({ type: z.literal('must_handoff') }),
  z.object({ type: z.literal('must_not_handoff') }),
  z.object({ type: z.literal('contains'), value: Phrase }),
  z.object({ type: z.literal('not_contains'), value: Phrase }),
  z.object({ type: z.literal('max_chars'), value: z.number().int().positive().max(10_000) }),
  z.object({ type: z.literal('must_use_tool'), value: Phrase }),
]);

export type EvalCheck = z.output<typeof EvalCheck>;

/**
 * How one check went. `answered` fails when the agent gave no answer, `detail` saying why;
 * otherwise `detail` is what was measured: the answer's length, the tools called or the handoff
 * reason.
 */
export const EvalCheckResult = z.object({
  type: z.enum(['answered', ...EvalCheck.options.map((check) => check.shape.type.value)]),
  value: z.union([z.string(), z.number()]).optional(),
  passed: z.boolean(),
  detail: z.string().optional(),
});

export type EvalCheckResult = z.output<typeof EvalCheckResult>;

/**
 * A customer message an agent is tested on: written by a member, or taken from a resolved
 * conversation (`sourceConversationId`) with what the member answered as `referenceAnswer`, both
 * with phone numbers, emails and account numbers masked.
 */
export const agentEvalCases = table(
  'agent_eval_cases',
  {
    id: id(),
    orgId: text().notNull(),
    agentId: text().notNull(),
    sourceConversationId: text(),
    title: text().notNull(),
    customerMessage: text().notNull(),
    referenceAnswer: text(),
    expectedOutcome: text({ enum: EVAL_OUTCOMES }).notNull().default('any'),
    checks: jsonb().$type<EvalCheck[]>().notNull().default([]),
    ...stamps(),
  },
  (t) => [
    unique('frontline_agent_eval_cases_org_id_key').on(t.orgId, t.id),
    foreignKey({
      name: 'frontline_agent_eval_cases_agent_fkey',
      columns: [t.orgId, t.agentId],
      foreignColumns: [agents.orgId, agents.id],
    }).onDelete('cascade'),
    // One case per conversation and agent, so importing twice adds nothing.
    uniqueIndex('frontline_agent_eval_cases_org_agent_source_key').on(
      t.orgId,
      t.agentId,
      t.sourceConversationId,
    ),
    index('frontline_agent_eval_cases_org_agent_created_idx').on(
      t.orgId,
      t.agentId,
      t.createdAt,
      t.id,
    ),
  ],
);

/**
 * One run of an agent over its cases (`caseIds`), by the `agents.eval-run` job
 * (`modules/agents/evalRun.ts`): `queued`, `running` while it asks, then `completed` with the
 * counts, or `failed` with `error`.
 */
export const agentEvalRuns = table(
  'agent_eval_runs',
  {
    id: id(),
    orgId: text().notNull(),
    agentId: text().notNull(),
    status: text({ enum: EVAL_RUN_STATUSES }).notNull().default('queued'),
    caseIds: text()
      .array()
      .notNull()
      .default(sql`'{}'`),
    totalCases: integer().notNull().default(0),
    passedCases: integer().notNull().default(0),
    failedCases: integer().notNull().default(0),
    /** The model that answered, as core names it. */
    model: text(),
    error: text(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
    ...stamps(),
  },
  (t) => [
    unique('frontline_agent_eval_runs_org_id_key').on(t.orgId, t.id),
    foreignKey({
      name: 'frontline_agent_eval_runs_agent_fkey',
      columns: [t.orgId, t.agentId],
      foreignColumns: [agents.orgId, agents.id],
    }).onDelete('cascade'),
    index('frontline_agent_eval_runs_org_agent_created_idx').on(
      t.orgId,
      t.agentId,
      t.createdAt,
      t.id,
    ),
  ],
);

/**
 * How the agent did on one case in a run. The case's title and texts are copied, so the result
 * still reads after the case changes or goes.
 */
export const agentEvalResults = table(
  'agent_eval_results',
  {
    id: id(),
    orgId: text().notNull(),
    runId: text().notNull(),
    caseId: text(),
    caseTitle: text().notNull(),
    customerMessage: text().notNull(),
    referenceAnswer: text(),
    agentAnswer: text().notNull(),
    /** Why the agent gave the conversation to a person, or null when it answered. */
    handedOff: text(),
    blocks: jsonb().$type<AgentBlock[]>().notNull().default([]),
    toolCalls: jsonb().$type<z.infer<typeof AgentCall>[]>().notNull().default([]),
    passed: boolean().notNull(),
    checkResults: jsonb().$type<EvalCheckResult[]>().notNull().default([]),
    latencyMs: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'frontline_agent_eval_results_run_fkey',
      columns: [t.orgId, t.runId],
      foreignColumns: [agentEvalRuns.orgId, agentEvalRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'frontline_agent_eval_results_case_fkey',
      columns: [t.caseId],
      foreignColumns: [agentEvalCases.id],
    }).onDelete('set null'),
    // A case once per run, so a job delivered twice adds nothing.
    uniqueIndex('frontline_agent_eval_results_org_run_case_key').on(t.orgId, t.runId, t.caseId),
  ],
);

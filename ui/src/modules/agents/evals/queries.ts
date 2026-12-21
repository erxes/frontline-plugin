import type { InferClientOutputs } from '@orpc/client';
import type { Client } from '@frontline/api';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { useChange } from '~/shared/hooks.ts';
import { agentPath } from '@/agents/queries.ts';

type Outputs = InferClientOutputs<Client>['agents']['evals'];

export type EvalCase = Outputs['listCases'][number];

export type EvalRun = Outputs['listRuns'][number];

export type EvalResult = Outputs['getRun']['results'][number];

export type Candidate = Outputs['mine'][number];

export type EvalCheck = EvalCase['checks'][number];

export type CheckResult = EvalResult['checkResults'][number];

export type Outcome = EvalCase['expectedOutcome'];

export const OUTCOMES: Outcome[] = ['answer', 'handoff', 'any'];

export const evalsPath = (agentId: string) => `${agentPath(agentId)}/evals`;

export const minePath = (agentId: string) => `${evalsPath(agentId)}/mine`;

/** How often a run under way is read again. */
const POLL_MS = 2000;

export const underWay = (run?: Pick<EvalRun, 'status'>) =>
  run?.status === 'queued' || run?.status === 'running';

export const useEvalCases = (agentId: string) =>
  useQuery(orpc.agents.evals.listCases.queryOptions({ input: { agentId } }));

/** The agent's latest runs, read again while the newest is under way. */
export const useEvalRuns = (agentId: string, enabled = true) =>
  useQuery({
    ...orpc.agents.evals.listRuns.queryOptions({ input: { agentId } }),
    enabled,
    refetchInterval: (query) => (underWay(query.state.data?.[0]) ? POLL_MS : false),
  });

/** One run with its results, read again while it is under way. */
export const useEvalRun = (id: string | undefined) =>
  useQuery({
    ...orpc.agents.evals.getRun.queryOptions({ input: { id: id ?? '' } }),
    enabled: Boolean(id),
    refetchInterval: (query) => (underWay(query.state.data) ? POLL_MS : false),
  });

export const useEvalChange = () => useChange(orpc.agents.evals.key());

/** The share of a run's cases that passed, as a whole percentage, or null before any ran. */
export const passRate = ({ passedCases, failedCases }: EvalRun) => {
  const ran = passedCases + failedCases;

  return ran === 0 ? null : Math.round((passedCases / ran) * 100);
};

/** What an expected outcome and a check are called on screen. */
export const useEvalLabels = () => {
  const { t } = useTranslation('frontline');

  const outcome = (picked: Outcome) =>
    ({
      answer: t('eval-outcome-answer', 'Answers'),
      handoff: t('eval-outcome-handoff', 'Hands off'),
      any: t('eval-outcome-any', 'Either'),
    })[picked];

  const check = ({ type, value: given }: Pick<CheckResult, 'type' | 'value'>) => {
    const value = String(given ?? '');

    return {
      answered: t('eval-check-answered', 'Answers at all'),
      must_handoff: t('eval-check-must-handoff', 'Hands off'),
      must_not_handoff: t('eval-check-must-not-handoff', 'Does not hand off'),
      contains: t('eval-check-contains', 'Says “{{value}}”', { value }),
      not_contains: t('eval-check-not-contains', 'Never says “{{value}}”', { value }),
      max_chars: t('eval-check-max-chars', 'At most {{value}} characters', { value }),
      must_use_tool: t('eval-check-must-use-tool', 'Calls {{value}}', { value }),
    }[type];
  };

  return { outcome, check };
};

import { IconHistory, IconPlayerPlay, IconRobot } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Button, PageContainer, ScrollArea } from 'erxes-ui';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { AppHeader } from '~/shared/Header.tsx';
import { useCan } from '~/shared/permissions.ts';
import { AGENTS_PATH, agentPath, useAgent } from '@/agents/queries.ts';
import { CasesCard } from './CasesCard.tsx';
import { ResultsCard } from './ResultsCard.tsx';
import { evalsPath, minePath, underWay, useEvalChange, useEvalRuns } from './queries.ts';

/** An agent's evals page under its header: the agent, then `page`, with `actions` at the right. */
export const EvalsFrame = ({
  agentId,
  page,
  actions,
  children,
}: {
  agentId: string;
  page: { label: string; to: string }[];
  actions?: ReactNode;
  children: ReactNode;
}) => {
  const { t } = useTranslation('frontline');
  const name = useAgent(agentId).data?.name ?? '…';

  return (
    <PageContainer>
      <AppHeader
        icon={IconRobot}
        app={{ label: t('ai-agents', 'AI agents'), to: AGENTS_PATH }}
        levels={[{ label: name, to: agentPath(agentId) }, ...page]}
      >
        {actions}
      </AppHeader>
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-6">{children}</div>
      </ScrollArea>
    </PageContainer>
  );
};

/** Starts a run of every case, and shows it once queued. */
const RunButton = ({
  agentId,
  onStarted,
}: {
  agentId: string;
  onStarted: (id: string) => void;
}) => {
  const { t } = useTranslation('frontline');
  const change = useEvalChange();
  const running = underWay(useEvalRuns(agentId).data?.[0]);

  const start = useMutation(
    orpc.agents.evals.startRun.mutationOptions({
      ...change,
      onSuccess: (run) => {
        change.onSuccess();
        onStarted(run.id);
      },
    }),
  );

  return (
    <Button disabled={running || start.isPending} onClick={() => start.mutate({ agentId })}>
      <IconPlayerPlay />
      {running ? t('eval-running', 'Running') : t('eval-run', 'Run evals')}
    </Button>
  );
};

/**
 * `/frontline/agents/:id/evals`: the agent's eval cases and how its runs did on them, to see
 * whether a change to what it is told made it better or worse.
 */
export const AgentEvalsPage = () => {
  const { t } = useTranslation('frontline');
  const { id = '' } = useParams();
  const [runId, setRunId] = useState<string>();
  const manage = useCan()('integrationManage');

  return (
    <EvalsFrame
      agentId={id}
      page={[{ label: t('eval-evals', 'Evals'), to: evalsPath(id) }]}
      actions={
        manage && (
          <>
            <Button variant="outline" render={<Link to={minePath(id)} />}>
              <IconHistory />
              <span className="max-sm:sr-only">{t('eval-mine', 'From past chats')}</span>
            </Button>
            <RunButton agentId={id} onStarted={setRunId} />
          </>
        )
      }
    >
      <ResultsCard agentId={id} runId={runId} onPick={setRunId} />
      {manage && <CasesCard agentId={id} />}
    </EvalsFrame>
  );
};

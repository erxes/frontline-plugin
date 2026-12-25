import { IconDots, IconRobot, IconTrash } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Form,
  PageContainer,
  ScrollArea,
  Skeleton,
  toast,
  useMediaQuery,
} from 'erxes-ui';
import type { ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { AppHeader } from '~/shared/Header.tsx';
import { ListError } from '~/shared/List.tsx';
import { useCan } from '~/shared/permissions.ts';
import { ActionsMenu } from '~/shared/Records.tsx';
import { useLeaveGuard } from '~/shared/Settings.tsx';
import { AnswersCard } from './AnswersCard.tsx';
import { ApprovalNotice } from './ApprovalNotice.tsx';
import { EvalsButton } from './evals/EvalsButton.tsx';
import { FailureNotice, useLastFailure } from './FailureNotice.tsx';
import { JobCard } from './JobCard.tsx';
import { KnowledgeCard } from './KnowledgeCard.tsx';
import { MoreOptions } from './MoreOptions.tsx';
import { usePortalHealth } from './portals.ts';
import {
  type Agent,
  type AgentFields,
  AGENTS_PATH,
  agentPath,
  fieldsOf,
  useAgent,
  useAgentChange,
  useAgents,
  useDeleteAgent,
} from './queries.ts';
import { starterOf, useStarters } from './starters.ts';
import { TryCard } from './TryCard.tsx';
import { WordsCard } from './WordsCard.tsx';

const FORM = 'frontline-agent';

/** The agent's page under its header, whose `children` sit at the right. */
const Page = ({
  name,
  id,
  actions,
  children,
}: {
  name: string;
  id: string;
  actions?: ReactNode;
  children: ReactNode;
}) => {
  const { t } = useTranslation('frontline');
  const wide = useMediaQuery('(min-width: 640px)');

  return (
    <PageContainer>
      <AppHeader
        icon={IconRobot}
        app={{ label: t('ai-agents', 'AI agents'), to: AGENTS_PATH }}
        levels={wide ? [{ label: name, to: agentPath(id) }] : []}
      >
        {actions}
      </AppHeader>
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-6">{children}</div>
      </ScrollArea>
    </PageContainer>
  );
};

/**
 * Whether the agent is ready to answer, and where it does: a seller without a portal, a portal
 * whose app is gone, or an agent with nothing to answer from, needs work first. It is live where
 * it answers on autopilot; where it only drafts in shadow, it sends customers nothing.
 */
const AgentStatus = ({ agent }: { agent: Agent }) => {
  const { t } = useTranslation('frontline');
  const starter = starterOf(useStarters(), agent.instructions);
  const listed = useAgents().data?.find(({ id }) => id === agent.id);
  const portal = usePortalHealth(agent.portalId);
  const failure = useLastFailure(agent);
  const count = listed?.integrationCount;
  const live = listed?.autopilotCount ?? 0;
  const broken = portal !== null && portal.state !== 'on' && portal.state !== 'unknown';

  const missing =
    starter?.portal && !agent.portalId
      ? t('agent-status-portal', 'Missing portal')
      : broken
        ? t('agent-status-portal-off', 'Business app not working')
        : agent.knowledge.length === 0 && !agent.portalId && !agent.web
          ? t('agent-status-knowledge', 'No knowledge')
          : null;

  // Ready takes a portal core says works, not one it hasn't told of.
  const ready = !missing && (agent.portalId === null || portal?.state === 'on');

  return (
    <span className="flex items-center gap-2">
      {missing && <Badge variant="warning">{missing}</Badge>}
      {failure && <Badge variant="warning">{t('agent-status-failed', 'Last answer failed')}</Badge>}
      {live > 0 && (
        <Badge variant="success">
          {t('agent-status-live', {
            defaultValue_one: '● Live on {{count}} integration',
            defaultValue_other: '● Live on {{count}} integrations',
            count: live,
          })}
        </Badge>
      )}
      {live === 0 && count !== undefined && count > 0 && (
        <Badge variant="info">
          {t('agent-status-drafting', {
            defaultValue_one: 'Drafting on {{count}} integration',
            defaultValue_other: 'Drafting on {{count}} integrations',
            count,
          })}
        </Badge>
      )}
      {count === 0 && (
        <Badge variant={ready ? 'info' : 'muted'}>
          {ready
            ? t('agent-status-ready', 'Ready, not live yet')
            : t('agent-status-off', 'Not live')}
        </Badge>
      )}
    </span>
  );
};

const AgentMenu = ({ id }: { id: string }) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const deleteAgent = useDeleteAgent();

  return (
    <ActionsMenu
      trigger={
        <Button variant="outline" size="icon" aria-label={t('agent-menu', 'AI agent actions')}>
          <IconDots />
        </Button>
      }
      actions={[
        {
          value: 'delete',
          icon: <IconTrash />,
          label: t('delete', 'Delete'),
          onSelect: () => void deleteAgent(id, () => void navigate(AGENTS_PATH)),
        },
      ]}
    />
  );
};

/** What tells one state of an agent from another. */
const versionOf = ({ updatedAt, knowledge }: Agent) =>
  JSON.stringify([updatedAt, knowledge.map(({ id }) => id)]);

/** The agent's form, and `save`, which tells the version saved, or nothing when it refused. */
const useAgentForm = (agent: Agent) => {
  const { t } = useTranslation('frontline');
  const change = useAgentChange();
  const form = useForm<AgentFields>({ defaultValues: fieldsOf(agent) });

  const update = useMutation(
    orpc.agents.update.mutationOptions({
      ...change,
      onSuccess: (saved) => {
        form.reset(fieldsOf(saved));
        change.onSuccess();
        toast({ title: t('agent-saved', 'Saved') });
      },
    }),
  );

  const store = (values: AgentFields) =>
    update.mutateAsync({ id: agent.id, ...values }).then(versionOf, () => undefined);

  const save = async () => {
    if (!form.formState.isDirty) return versionOf(agent);

    let saved: string | undefined;

    await form.handleSubmit(async (values) => {
      saved = await store(values);
    })();

    return saved;
  };

  const submit = form.handleSubmit(async (values) => {
    await store(values);
  });

  return { form, save, submit, saving: update.isPending };
};

/** The agent on its page: what it is told, knows and answers, with a chat to try it beside. */
const AgentEditor = ({ agent }: { agent: Agent }) => {
  const { t } = useTranslation('frontline');
  const editable = useCan()('integrationManage');
  const { form, save, submit, saving } = useAgentForm(agent);
  const { isDirty } = form.formState;

  useLeaveGuard(isDirty, agentPath(agent.id));

  return (
    <Page
      id={agent.id}
      name={agent.name}
      actions={
        <>
          <span className="max-sm:hidden">
            <AgentStatus agent={agent} />
          </span>
          {editable && (
            <>
              <EvalsButton agentId={agent.id} />
              <AgentMenu id={agent.id} />
              <Button type="submit" form={FORM} disabled={saving || !isDirty}>
                {saving ? t('saving', 'Saving…') : t('save', 'Save')}
              </Button>
            </>
          )}
        </>
      }
    >
      <ApprovalNotice />
      <FailureNotice agent={agent} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-3">
          <Form {...form}>
            <form id={FORM} className="contents" onSubmit={(event) => void submit(event)}>
              <fieldset disabled={!editable} className="contents">
                <JobCard />
                <WordsCard />
                <KnowledgeCard agent={agent} editable={editable} />
                <AnswersCard agent={agent} editable={editable} />
                <MoreOptions />
              </fieldset>
            </form>
          </Form>
        </div>
        {editable && (
          <div className="min-w-0 lg:sticky lg:top-0 lg:col-span-2 lg:self-start">
            <TryCard agentId={agent.id} save={save} />
          </div>
        )}
      </div>
    </Page>
  );
};

/** A customer agent on a page of its own. */
export const AgentPage = () => {
  const { id = '' } = useParams();
  const agent = useAgent(id);

  if (agent.data) return <AgentEditor key={id} agent={agent.data} />;

  return (
    <Page id={id} name="…">
      {agent.error ? (
        <ListError error={agent.error} retry={() => void agent.refetch()} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5" aria-busy>
          <Skeleton className="h-96 lg:col-span-3" />
          <Skeleton className="h-96 lg:col-span-2" />
        </div>
      )}
    </Page>
  );
};

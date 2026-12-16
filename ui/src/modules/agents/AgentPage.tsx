import { orpc as core } from '@erxes/core-contract/client';
import { IconDots, IconRobot, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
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
import { Link, useNavigate, useParams } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { AppHeader } from '~/shared/Header.tsx';
import { ListError } from '~/shared/List.tsx';
import { useCan } from '~/shared/permissions.ts';
import { ActionsMenu } from '~/shared/Records.tsx';
import { useLeaveGuard } from '~/shared/Settings.tsx';
import { AnswersCard } from './AnswersCard.tsx';
import { ApprovalNotice } from './ApprovalNotice.tsx';
import { KnowledgeCard } from './KnowledgeCard.tsx';
import { MoreOptions } from './MoreOptions.tsx';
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

/** On how many integrations it answers, of every channel. */
const AnswersBadge = ({ id }: { id: string }) => {
  const { t } = useTranslation('frontline');
  const count = useAgents().data?.find((agent) => agent.id === id)?.integrationCount;

  if (count === undefined) return null;

  return count > 0 ? (
    <Badge variant="success">{t('agent-answers-count', '● Answers on {{count}}', { count })}</Badge>
  ) : (
    <Badge variant="muted">{t('agent-answers-none', 'Not answering')}</Badge>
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
            <AnswersBadge id={agent.id} />
          </span>
          {editable && (
            <>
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
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-3">
          <Form {...form}>
            <form id={FORM} className="contents" onSubmit={(event) => void submit(event)}>
              <fieldset disabled={!editable} className="contents">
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

const EmployeePage = ({ agent, coreAgentId }: { agent: Agent; coreAgentId: string }) => {
  const editable = useCan()('integrationManage');

  const employee = useQuery(
    core.agents.get.queryOptions({ input: { id: coreAgentId }, retry: false }),
  );

  const name = employee.data?.name ?? agent.name;

  return (
    <Page id={agent.id} name={name} actions={editable && <AgentMenu id={agent.id} />}>
      <ApprovalNotice />
      <Link
        className="truncate font-medium underline"
        to={`/settings/agents/${encodeURIComponent(coreAgentId)}`}
      >
        {name}
      </Link>
      <KnowledgeCard agent={agent} editable={editable} />
      <AnswersCard agent={agent} editable={editable} />
    </Page>
  );
};

/** A customer agent on a page of its own. */
export const AgentPage = () => {
  const { id = '' } = useParams();
  const agent = useAgent(id);

  if (agent.data?.coreAgentId)
    return <EmployeePage agent={agent.data} coreAgentId={agent.data.coreAgentId} />;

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

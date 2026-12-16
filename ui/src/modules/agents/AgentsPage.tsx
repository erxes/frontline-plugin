import { orpc as core } from '@erxes/core-contract/client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { orpc } from '~/orpc.ts';
import {
  IconBook,
  IconCalendarPlus,
  IconLetterCase,
  IconMessages,
  IconRobot,
  IconTrash,
  IconUser,
  IconUserPlus,
} from '@tabler/icons-react';
import {
  Badge,
  Button,
  Combobox,
  EntityPicker,
  Popover,
  buttonVariants,
  Empty,
  PageContainer,
  RecordTable,
  type RecordTableColumnDef,
  RecordTableInlineCell,
  useMediaQuery,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { AppHeader } from '~/shared/Header.tsx';
import { CreateButton, ListError } from '~/shared/List.tsx';
import { useCan } from '~/shared/permissions.ts';
import { MemberLine } from '~/shared/Person.tsx';
import { RowActions } from '~/shared/Records.tsx';
import { column as columnOf, DateCell, Rows } from '~/shared/Table.tsx';
import { ApprovalNotice } from './ApprovalNotice.tsx';
import {
  agentPath,
  type ListedAgent,
  newAgentPath,
  useAgentChange,
  useAgents,
  useDeleteAgent,
} from './queries.ts';

const column = columnOf<ListedAgent>;

const NameCell = ({ agent }: { agent: ListedAgent }) => (
  <RecordTableInlineCell>
    <Link
      to={agentPath(agent.id)}
      className={buttonVariants({ variant: 'ghost', className: 'w-full justify-start' })}
    >
      <span className="truncate">{agent.name}</span>
    </Link>
  </RecordTableInlineCell>
);

const MoreCell = ({ agent }: { agent: ListedAgent }) => {
  const { t } = useTranslation('frontline');
  const deleteAgent = useDeleteAgent();

  return (
    <RowActions
      label={t('account-actions', 'Actions for {{name}}', { name: agent.name })}
      actions={[
        {
          value: 'delete',
          icon: <IconTrash />,
          label: t('delete', 'Delete'),
          onSelect: () => void deleteAgent(agent.id),
        },
      ]}
    />
  );
};

const useColumns = (manage: boolean): RecordTableColumnDef<ListedAgent>[] => {
  const { t } = useTranslation('frontline');

  return [
    {
      id: 'more',
      header: () => <RecordTable.ColumnSelector />,
      cell: ({ row }) => manage && <MoreCell agent={row.original} />,
      size: 33,
    },
    column('name', t('name', 'Name'), IconLetterCase, 260, (agent) => <NameCell agent={agent} />),
    column('answers', t('agent-answers-on', 'Answers on'), IconMessages, 140, (agent) => (
      <RecordTableInlineCell>
        {agent.integrationCount > 0 && (
          <Badge variant="success">
            {t('agent-integrations', {
              defaultValue_one: '{{count}} integration',
              defaultValue_other: '{{count}} integrations',
              count: agent.integrationCount,
            })}
          </Badge>
        )}
      </RecordTableInlineCell>
    )),
    column('knowledge', t('agent-knowledge', 'Knowledge'), IconBook, 120, (agent) => (
      <RecordTableInlineCell>{agent.knowledgeCount}</RecordTableInlineCell>
    )),
    column('createdBy', t('created-by', 'Created by'), IconUser, 200, (agent) => (
      <RecordTableInlineCell>
        <MemberLine id={agent.createdBy} />
      </RecordTableInlineCell>
    )),
    column('createdAt', t('created-at', 'Created at'), IconCalendarPlus, 140, (agent) => (
      <DateCell date={agent.createdAt} />
    )),
  ];
};

const EmployeePicker = ({ agents }: { agents: ListedAgent[] }) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const wide = useMediaQuery('(min-width: 640px)');
  const [open, setOpen] = useState(false);
  const employees = useQuery(core.agents.list.queryOptions({ enabled: open }));
  const link = useMutation(orpc.agents.link.mutationOptions(useAgentChange()));
  const linked = new Set(agents.map((agent) => agent.coreAgentId));
  const label = t('agent-use-employee', 'Use an AI employee');

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        render={
          <Button
            variant="outline"
            size={wide ? 'default' : 'icon'}
            aria-label={label}
            disabled={link.isPending}
          >
            {wide ? label : <IconUserPlus />}
          </Button>
        }
      />
      <Combobox.Content align="end">
        <EntityPicker
          items={(employees.data?.data ?? []).filter(({ id }) => !linked.has(id))}
          itemKey={({ id, name }) => ({ id, label: name })}
          renderItem={({ name }) => <span className="truncate">{name}</span>}
          value={[]}
          loading={employees.isPending}
          error={employees.error}
          searchPlaceholder={label}
          onValueChange={([coreAgentId]) => {
            if (!coreAgentId) return;
            setOpen(false);
            link.mutate({ coreAgentId }, { onSuccess: ({ id }) => void navigate(agentPath(id)) });
          }}
        />
      </Combobox.Content>
    </Popover>
  );
};

const NoAgents = ({ manage }: { manage: boolean }) => {
  const { t } = useTranslation('frontline');

  return (
    <Empty variant="outline" className="m-3">
      <Empty.Header>
        <Empty.Media>
          <IconRobot />
        </Empty.Media>
        <Empty.Title>{t('agents-none', 'No AI agents yet')}</Empty.Title>
      </Empty.Header>
      {manage && (
        <Empty.Content>
          <Link to={newAgentPath()} className={buttonVariants()}>
            {t('agent-new', 'Create agent')}
          </Link>
        </Empty.Content>
      )}
    </Empty>
  );
};

/** The organisation's customer agents: what answers customers, on what and from how much. */
export const AgentsPage = () => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const manage = useCan()('integrationManage');
  const { data: agents = [], isPending, error, refetch } = useAgents();
  const columns = useColumns(manage);

  return (
    <PageContainer>
      <AppHeader icon={IconRobot} app={{ label: t('ai-agents', 'AI agents') }}>
        {manage && <EmployeePicker agents={agents} />}
        <CreateButton
          allowed={manage}
          label={t('agent-new', 'Create agent')}
          onClick={() => void navigate(newAgentPath())}
        />
      </AppHeader>
      <ApprovalNotice className="m-3 mb-0 w-auto" />
      {error ? (
        <ListError error={error} retry={() => void refetch()} />
      ) : !isPending && agents.length === 0 ? (
        <NoAgents manage={manage} />
      ) : (
        <RecordTable.Provider
          tableId="frontline_agents"
          columns={columns}
          data={agents}
          stickyColumns={['more', 'name']}
          className="m-3"
        >
          <Rows isPending={isPending} skeletons={3} />
        </RecordTable.Provider>
      )}
    </PageContainer>
  );
};

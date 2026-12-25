import { IconChecklist, IconRobot } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, toast } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { useCan } from '~/shared/permissions.ts';
import { ActionsMenu } from '~/shared/Records.tsx';
import { agentsQuery } from '~/shared/reference.ts';
import { useEvalChange } from './queries.ts';

/** The menu that saves the conversation's opening question as an eval case of the agent picked. */
const AgentsMenu = ({ conversationId }: { conversationId: string }) => {
  const { t } = useTranslation('frontline');
  const agents = useQuery(agentsQuery).data ?? [];
  const change = useEvalChange();
  const label = t('eval-add-conversation', 'Add to agent evals');

  const add = useMutation(
    orpc.agents.evals.addFromConversation.mutationOptions({
      ...change,
      onSuccess: () => {
        change.onSuccess();
        toast({ title: t('eval-added', 'Added to the evals') });
      },
    }),
  );

  if (agents.length === 0) return null;

  return (
    <ActionsMenu
      trigger={
        <Button variant="ghost" size="icon" aria-label={label} disabled={add.isPending}>
          <IconChecklist />
        </Button>
      }
      actions={agents.map((agent) => ({
        value: agent.id,
        icon: <IconRobot />,
        label: agent.name,
        onSelect: () => add.mutate({ agentId: agent.id, conversationId }),
      }))}
    />
  );
};

/** "Add to agent evals", for a member who manages the organisation's customer agents. */
export const AddToEvals = ({ conversationId }: { conversationId: string }) =>
  useCan()('integrationManage') ? <AgentsMenu conversationId={conversationId} /> : null;

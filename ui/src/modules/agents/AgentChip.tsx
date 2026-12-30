import { IconPlus, IconRobot } from '@tabler/icons-react';
import { RecordLink } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import type { Integration } from '@/inbox/queries.ts';
import { INTEGRATION_TYPE } from '~/plugin.ts';
import { takesNotesOnly } from '~/shared/kinds.tsx';
import { useAgents } from './queries.ts';

/** The agent that answers an integration, or a way to add one: a link to the integration's AI agent tab. */
export const AgentChip = ({ integration }: { integration: Integration }) => {
  const { t } = useTranslation('frontline');
  const agents = useAgents().data;
  const { id, kind, agentId, canManage } = integration;

  if (!integration.isConnected || takesNotesOnly(kind) || (!agentId && !canManage)) return null;

  const name = agents?.find((agent) => agent.id === agentId)?.name ?? t('ai-agent', 'AI agent');

  return (
    <RecordLink
      look="chip"
      record={{ contentType: INTEGRATION_TYPE, contentId: id, tab: 'bot' }}
      title={agentId ? t('agent-answers-here', 'Answered by {{name}}', { name }) : undefined}
      className="max-w-40"
    >
      {agentId ? (
        <IconRobot className="size-4 shrink-0" />
      ) : (
        <IconPlus className="size-4 shrink-0" />
      )}
      <span className="truncate">{name}</span>
    </RecordLink>
  );
};

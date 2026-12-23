import { IconPlus, IconRobot } from '@tabler/icons-react';
import { Button, useOpenRecord } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import type { Integration } from '@/inbox/queries.ts';
import { INTEGRATION_TYPE } from '~/plugin.ts';
import { takesNotesOnly } from '~/shared/kinds.tsx';
import { useAgents } from './queries.ts';

/** The agent that answers an integration, or a quiet button to add one, in the integration's panel. */
export const AgentChip = ({ integration }: { integration: Integration }) => {
  const { t } = useTranslation('frontline');
  const { open } = useOpenRecord();
  const agents = useAgents().data;
  const { id, kind, agentId, canManage } = integration;

  if (!integration.isConnected || takesNotesOnly(kind) || (!agentId && !canManage)) return null;

  const name = agents?.find((agent) => agent.id === agentId)?.name ?? t('ai-agent', 'AI agent');

  return (
    <Button
      variant={agentId ? 'secondary' : 'ghost'}
      tone={agentId ? undefined : 'muted'}
      size="sm"
      className="max-w-40 min-w-0"
      aria-label={agentId ? t('agent-answers-here', 'Answered by {{name}}', { name }) : undefined}
      onClick={() => open({ contentType: INTEGRATION_TYPE, contentId: id, tab: 'bot' })}
    >
      {agentId ? <IconRobot /> : <IconPlus />}
      <span className="truncate">{name}</span>
    </Button>
  );
};

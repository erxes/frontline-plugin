import {
  IconChevronRight,
  IconClockPlay,
  IconPlus,
  IconRobot,
  IconUsers,
} from '@tabler/icons-react';
import {
  buttonVariants,
  PanelField,
  PanelSection,
  Select,
  ToggleGroup,
  type TRecordSlotProps,
} from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApprovalNotice } from '@/agents/ApprovalNotice.tsx';
import { InfoTip } from '@/agents/InfoTip.tsx';
import {
  agentPath,
  type ListedAgent,
  newAgentPath,
  useAgents,
  useSetAgent,
} from '@/agents/queries.ts';
import { takesNotesOnly } from '~/shared/kinds.tsx';
import { PanelSkeleton, ReadOnly } from '~/shared/Panel.tsx';
import { useCan } from '~/shared/permissions.ts';
import { useSpanText } from '~/shared/spanText.ts';
import { type Integration, useIntegration } from './queries.ts';

/** The Select's value for no wait. */
const NEVER = 'never';

/** The waits a member picks from before the agent answers again. */
const TAKE_BACK_MINUTES = [15, 60, 240, 1440, 4320];

const Refusal = ({ error }: { error: Error }) => (
  <p role="alert" className="p-3 text-sm text-destructive-text">
    {error.message}
  </p>
);

/** When the agent steps back, and what each kind of integration leaves to people. */
const useAnswersTip = (kind: string) => {
  const { t } = useTranslation('frontline');

  const ofKind: Record<string, string> = {
    facebook: t('agent-tip-meta', 'It answers direct messages, not comments.'),
    instagram: t('agent-tip-meta', 'It answers direct messages, not comments.'),
    telegram: t('agent-tip-telegram', 'It answers private chats, not groups.'),
    discord: t('agent-tip-discord', 'It answers direct messages and mentions.'),
    mail: t('agent-tip-mail', 'It skips auto-replies and bulk mail.'),
  };

  return [
    t('agent-tip', 'It answers until a member replies or is assigned.'),
    ...(ofKind[kind] ? [ofKind[kind]] : []),
  ].join(' ');
};

const ANSWERERS = ['people', 'agent'] as const;

/** People or an AI agent, as two halves of one switch. */
const WhoAnswers = ({
  agent,
  kind,
  onChange,
}: {
  agent: boolean;
  kind: string;
  onChange: (agent: boolean) => void;
}) => {
  const { t } = useTranslation('frontline');
  const label = t('agent-who-answers', 'Who answers first');
  const names = { people: t('people', 'People'), agent: t('ai-agent', 'AI agent') };
  const icons = { people: IconUsers, agent: IconRobot };

  return (
    <div className="flex flex-col gap-2 px-3">
      <span className="flex items-center gap-1 text-sm font-medium">
        {label}
        <InfoTip label={useAnswersTip(kind)} />
      </span>
      <ToggleGroup
        value={[agent ? 'agent' : 'people']}
        onValueChange={([picked]) => {
          if (picked) onChange(picked === 'agent');
        }}
        variant="outline"
        aria-label={label}
        className="w-full"
      >
        {ANSWERERS.map((one) => {
          const Icon = icons[one];

          return (
            <ToggleGroup.Item key={one} value={one} className="flex-1">
              <Icon />
              {names[one]}
            </ToggleGroup.Item>
          );
        })}
      </ToggleGroup>
    </div>
  );
};

/** The agent that answers, picked among the organisation's; a pick saves at once. */
const AgentRow = ({
  agents,
  agentId,
  onChange,
}: {
  agents: ListedAgent[];
  agentId: string | null;
  onChange: (agentId: string) => void;
}) => {
  const { t } = useTranslation('frontline');
  const reads = useCan()('integrationView');
  const label = t('bot-agent', 'Agent');
  const chosen = agents.find((agent) => agent.id === agentId);
  const unlisted = agentId && !chosen ? agentId : null;

  return (
    <PanelField icon={IconRobot} label={label} cell={false}>
      <span className="flex min-w-0 items-center">
        <Select
          value={agentId ?? ''}
          onValueChange={(next) => {
            if (typeof next === 'string' && next && next !== agentId) onChange(next);
          }}
        >
          <Select.Trigger variant="field" className="min-w-0 flex-1">
            <Select.Value placeholder={t('agent-choose', 'Choose an agent')}>
              {chosen?.name ?? (unlisted ? t('ai-agent', 'AI agent') : undefined)}
            </Select.Value>
          </Select.Trigger>
          <Select.Content>
            {unlisted && <Select.Item value={unlisted}>{t('ai-agent', 'AI agent')}</Select.Item>}
            {agents.map((agent) => (
              <Select.Item key={agent.id} value={agent.id}>
                {agent.name}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
        {chosen && reads && (
          <Link
            to={agentPath(chosen.id)}
            aria-label={t('agent-open', 'Open {{name}}', { name: chosen.name })}
            className={buttonVariants({ variant: 'ghost', size: 'icon' })}
          >
            <IconChevronRight />
          </Link>
        )}
      </span>
    </PanelField>
  );
};

/**
 * How long a customer waits on a person before the agent answers again, or Never; a pick saves
 * at once.
 */
const TakeBack = ({
  minutes,
  onChange,
}: {
  minutes: number | null;
  onChange: (minutes: number | null) => void;
}) => {
  const { t } = useTranslation('frontline');
  const span = useSpanText();
  const label = t('bot-agent-take-back', 'Answers again after');

  const options = [...new Set([...TAKE_BACK_MINUTES, ...(minutes ? [minutes] : [])])].toSorted(
    (a, b) => a - b,
  );

  return (
    <PanelField icon={IconClockPlay} label={label} cell={false}>
      <Select
        value={minutes ? String(minutes) : NEVER}
        onValueChange={(next) => {
          if (typeof next === 'string') onChange(next === NEVER ? null : Number(next));
        }}
      >
        <Select.Trigger variant="field">
          <Select.Value />
        </Select.Trigger>
        <Select.Content>
          <Select.Item value={NEVER}>{t('bot-agent-take-back-never', 'Never')}</Select.Item>
          {options.map((option) => (
            <Select.Item key={option} value={String(option)}>
              {span(option * 60)}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
    </PanelField>
  );
};

/**
 * Who answers the integration first. Turning the agent on picks the only one there is; among
 * several the member picks, and people answer until they do.
 */
const Answering = ({
  integration,
  agents,
}: {
  integration: Integration;
  agents: ListedAgent[];
}) => {
  const { t } = useTranslation('frontline');
  const makes = useCan()('integrationManage');
  const { set } = useSetAgent();
  const [choosing, setChoosing] = useState(false);
  const { id, kind, agentId, agentTakeBackMinutes, canManage } = integration;
  const on = Boolean(agentId) || choosing;
  const pick = (next: string | null) => set({ id, agentId: next });

  const turn = (agent: boolean) => {
    const [only, ...others] = agents;

    setChoosing(agent && (!only || others.length > 0));

    if (!agent && agentId) pick(null);

    if (agent && !agentId && only && others.length === 0) pick(only.id);
  };

  return (
    <>
      {on && <ApprovalNotice className="mx-3 w-auto" />}
      <ReadOnly when={!canManage}>
        <WhoAnswers agent={on} kind={kind} onChange={turn} />
        {on && (
          <div className="flex flex-col">
            {(agentId ?? agents.length > 0) && (
              <AgentRow agents={agents} agentId={agentId} onChange={pick} />
            )}
            {agentId && (
              <TakeBack
                minutes={agentTakeBackMinutes}
                onChange={(takeBackMinutes) => set({ id, takeBackMinutes })}
              />
            )}
            {makes && canManage && (
              <Link
                to={newAgentPath(id)}
                className={buttonVariants({
                  variant: agents.length > 0 ? 'ghost' : 'default',
                  size: 'sm',
                  className: 'mx-3 mt-2 self-start',
                })}
              >
                <IconPlus />
                {t('agent-new', 'Create agent')}
              </Link>
            )}
          </div>
        )}
      </ReadOnly>
    </>
  );
};

/** The AI agent tab of an integration that chats or mails: people answer it first, or an agent. */
export const AgentTab = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const integration = useIntegration(contentId);
  const agents = useAgents();
  const error = integration.error ?? agents.error;

  if (error) return <Refusal error={error} />;

  if (!integration.data || !agents.data) return <PanelSkeleton rows={2} />;

  if (!integration.data.isConnected)
    return (
      <p className="p-3 text-sm text-muted-foreground">
        {t('reconnect-needed', 'Reconnect needed')}
      </p>
    );

  if (takesNotesOnly(integration.data.kind))
    return (
      <p className="p-3 text-sm text-muted-foreground">
        {t('bot-agent-kinds', 'An agent answers chats and email, not calls or forms.')}
      </p>
    );

  return (
    <PanelSection title={t('ai-agent', 'AI agent')} icon={IconRobot}>
      <Answering key={contentId} integration={integration.data} agents={agents.data} />
    </PanelSection>
  );
};

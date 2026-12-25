import { IconPlus } from '@tabler/icons-react';
import { Badge, Button, Combobox, EntityPicker, Form, Popover, useOpenRecord } from 'erxes-ui';
import { useQuery } from '@tanstack/react-query';
import { channelsQuery } from '~/shared/reference.ts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { INTEGRATION_TYPE } from '~/plugin.ts';
import { KindIcon } from '~/shared/kinds.tsx';
import { type Agent, useAgents, useAnswerable, useSetAgent } from './queries.ts';

const useIntegrationLabel = () => {
  const channels = useQuery(channelsQuery).data?.channels ?? [];

  return ({ name, channelId }: { name: string; channelId: string }) => {
    const channel = channels.find((row) => row.id === channelId);

    if (!channel) return name;
    const duplicate = channels.some((row) => row.id !== channelId && row.name === channel.name);

    return [name, channel.name, duplicate && channel.id.slice(-6)].filter(Boolean).join(' · ');
  };
};

/** Adds an integration the member manages; one another agent answers names that agent. */
const AddIntegration = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('frontline');
  const label = useIntegrationLabel();
  const [open, setOpen] = useState(false);
  const integrations = useAnswerable();
  const agents = useAgents().data ?? [];
  const { set, isPending } = useSetAgent();

  const choices = (integrations.data ?? []).filter(
    (row) => row.canManage && row.agentId !== agentId,
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        render={
          <Button type="button" variant="outline" size="sm" disabled={isPending}>
            <IconPlus />
            {t('integration', 'Integration')}
          </Button>
        }
      />
      <Combobox.Content align="start">
        <EntityPicker
          items={choices}
          itemKey={(row) => ({ id: row.id, label: label(row) })}
          renderItem={(row) => {
            const other = agents.find(({ id }) => id === row.agentId);

            return (
              <span className="flex min-w-0 items-center gap-2">
                <KindIcon kind={row.kind} className="size-4 shrink-0" />
                <span className="truncate">{label(row)}</span>
                {other && (
                  <span className="truncate text-xs text-muted-foreground">{other.name}</span>
                )}
              </span>
            );
          }}
          value={[]}
          loading={integrations.isPending}
          error={integrations.error}
          searchPlaceholder={t('integration', 'Integration')}
          onValueChange={([id]) => {
            if (id === undefined) return;

            setOpen(false);
            set({ id, agentId });
          }}
        />
      </Combobox.Content>
    </Popover>
  );
};

type Answerable = NonNullable<ReturnType<typeof useAnswerable>['data']>[number];

/** How the agent answers an integration: on its own or as drafts, and when. */
const useRollout = () => {
  const { t } = useTranslation('frontline');

  return ({ agentMode, agentSchedule }: Answerable) =>
    [
      agentMode === 'shadow'
        ? t('agent-mode-shadow', 'Shadow')
        : t('agent-mode-autopilot', 'Autopilot'),
      agentSchedule?.mode === 'after_hours' && t('agent-schedule-after', 'After hours'),
      agentSchedule?.mode === 'business_hours' && t('agent-schedule-business', 'Business hours'),
    ]
      .filter(Boolean)
      .join(' · ');
};

/**
 * The integrations the agent answers, each with how it answers there and an × that hands it back
 * to people.
 */
export const AnswersCard = ({ agent, editable }: { agent: Agent; editable: boolean }) => {
  const { t } = useTranslation('frontline');
  const label = useIntegrationLabel();
  const rollout = useRollout();
  const { open } = useOpenRecord();
  const { set } = useSetAgent();
  const answered = (useAnswerable().data ?? []).filter((row) => row.agentId === agent.id);

  return (
    <Form.Section title={t('agent-rollout', 'Channels and rollout')}>
      <div className="flex flex-wrap items-center gap-2">
        {answered.map((row) => (
          <Badge
            key={row.id}
            variant="secondary"
            size="lg"
            className="max-w-full"
            onClose={row.canManage ? () => set({ id: row.id, agentId: null }) : undefined}
          >
            <button
              type="button"
              className="flex min-w-0 items-center gap-1.5"
              onClick={() => open({ contentType: INTEGRATION_TYPE, contentId: row.id, tab: 'bot' })}
            >
              <KindIcon kind={row.kind} className="size-3.5 shrink-0" />
              <span className="truncate">{label(row)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{rollout(row)}</span>
            </button>
          </Badge>
        ))}
        {!answered.length && (
          <span className="text-sm text-muted-foreground">
            {t('agent-unassigned', 'People answer until you assign an integration.')}
          </span>
        )}
        {editable && <AddIntegration agentId={agent.id} />}
      </div>
    </Form.Section>
  );
};

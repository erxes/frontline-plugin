import { IconPlus } from '@tabler/icons-react';
import { Badge, Button, Combobox, EntityPicker, Form, Popover, useOpenRecord } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { INTEGRATION_TYPE } from '~/plugin.ts';
import { KindIcon } from '~/shared/kinds.tsx';
import { type Agent, useAgents, useAnswerable, useSetAgent } from './queries.ts';

/** Adds an integration the member manages; one another agent answers names that agent. */
const AddIntegration = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('frontline');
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
          itemKey={({ id, name }) => ({ id, label: name })}
          renderItem={(row) => {
            const other = agents.find(({ id }) => id === row.agentId);

            return (
              <span className="flex min-w-0 items-center gap-2">
                <KindIcon kind={row.kind} className="size-4 shrink-0" />
                <span className="truncate">{row.name}</span>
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

/** The integrations the agent answers, each with an × that hands it back to people. */
export const AnswersCard = ({ agent, editable }: { agent: Agent; editable: boolean }) => {
  const { t } = useTranslation('frontline');
  const { open } = useOpenRecord();
  const { set } = useSetAgent();
  const answered = (useAnswerable().data ?? []).filter((row) => row.agentId === agent.id);

  return (
    <Form.Section title={t('agent-answers-on', 'Answers on')}>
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
              <span className="truncate">{row.name}</span>
            </button>
          </Badge>
        ))}
        {editable ? (
          <AddIntegration agentId={agent.id} />
        ) : (
          answered.length === 0 && (
            <span className="text-sm text-muted-foreground">{t('none', 'None')}</span>
          )
        )}
      </div>
    </Form.Section>
  );
};

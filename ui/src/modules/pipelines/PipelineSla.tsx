import { IconAlarm, IconClockCheck, IconMessage2, IconShieldCheck } from '@tabler/icons-react';
import { NumberField, PanelField, PanelSection, type TRecordSlotProps } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { WithPipeline } from './PipelinePanel.tsx';
import {
  type Pipeline,
  type PipelineFields,
  type Priority,
  PRIORITIES,
  useEditPipeline,
  usePriorityNames,
} from './queries.ts';
import { SwitchRow, PanelNote, ReadOnly } from '~/shared/Panel.tsx';

type SlaPolicy = NonNullable<PipelineFields['slaPolicy']>;

type SlaRule = SlaPolicy['rules'][number];

const toHours = (minutes: number | undefined) =>
  minutes ? Math.round((minutes / 60) * 100) / 100 : 0;

const toMinutes = (hours: number) => (hours > 0 ? Math.round(hours * 60) : undefined);

/** An hours field edited in place; zero keeps no clock. */
const HoursField = ({
  scope,
  minutes,
  onSave,
}: {
  scope: string;
  minutes: number | undefined;
  onSave: (minutes: number | undefined) => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <NumberField
      scope={scope}
      value={toHours(minutes)}
      formatValue={(hours) =>
        hours ? t('n-hours', '{{count}} h', { count: hours }) : t('not-kept', 'Not kept')
      }
      onSave={(hours) => onSave(toMinutes(hours))}
    />
  );
};

/** The SLA's switch, its warning and a first response and resolution time per priority. */
const SlaFields = ({ pipeline }: { pipeline: Pipeline }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditPipeline(pipeline.id);
  const policy: SlaPolicy = pipeline.slaPolicy ?? { enabled: false, rules: [] };
  const scope = `frontline-pipeline.${pipeline.id}.sla`;
  const priorities = usePriorityNames();

  const save = (patch: Partial<SlaPolicy>) => edit({ slaPolicy: { ...policy, ...patch } });

  const saveRule = (priority: Priority, patch: Partial<SlaRule>) =>
    save({
      rules: [
        ...policy.rules.filter((rule) => rule.priority !== priority),
        { ...policy.rules.find((rule) => rule.priority === priority), ...patch, priority },
      ],
    });

  return (
    <ReadOnly when={!pipeline.canManage}>
      <PanelSection title={t('pipeline-sla', 'SLA')}>
        <SwitchRow
          icon={IconShieldCheck}
          label={t('pipeline-sla-enabled', 'Keep an SLA')}

          checked={policy.enabled}
          onCheckedChange={(enabled) => save({ enabled })}
        />
        {policy.enabled && (
          <>
            <PanelNote>{t('sla-calendar', '24 hours a day, including weekends.')}</PanelNote>
            <PanelField icon={IconAlarm} label={t('pipeline-sla-warn-before', 'Warn before')}>
              <HoursField
                scope={`${scope}.warnBefore`}
                minutes={policy.warnBeforeMinutes}
                onSave={(warnBeforeMinutes) => save({ warnBeforeMinutes })}
              />
            </PanelField>
          </>
        )}
      </PanelSection>
      {policy.enabled &&
        PRIORITIES.map((priority) => {
          const rule = policy.rules.find((item) => item.priority === priority);
          const name = priorities[priority] ?? '';

          return (
            <PanelSection key={priority} title={name}>
              <PanelField icon={IconMessage2} label={t('first-response', 'First response')}>
                <HoursField
                  scope={`${scope}.${priority}.firstResponse`}
                  minutes={rule?.firstResponseMinutes}
                  onSave={(firstResponseMinutes) => saveRule(priority, { firstResponseMinutes })}
                />
              </PanelField>
              <PanelField icon={IconClockCheck} label={t('resolution', 'Resolution')}>
                <HoursField
                  scope={`${scope}.${priority}.resolution`}
                  minutes={rule?.resolutionMinutes}
                  onSave={(resolutionMinutes) => saveRule(priority, { resolutionMinutes })}
                />
              </PanelField>
            </PanelSection>
          );
        })}
    </ReadOnly>
  );
};

/**
 * The pipeline's SLA tab: each priority promises a first response and a resolution time, in
 * hours, edited in place; a time left at zero keeps no promise.
 */
export const PipelineSla = ({ contentId }: TRecordSlotProps) => (
  <WithPipeline id={contentId}>{(pipeline) => <SlaFields pipeline={pipeline} />}</WithPipeline>
);

import { IconCalendarTime, IconClock, IconWorld } from '@tabler/icons-react';
import { localTimeZone, PanelField, Select, ToggleGroup, useFormat, zoneOffset } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import type { Integration } from './queries.ts';

type Schedule = NonNullable<Integration['agentSchedule']>;

type ScheduleMode = Schedule['mode'];

/** The Select's value for no schedule. */
const ALWAYS = 'always';

const CHOICES = [ALWAYS, 'after_hours', 'business_hours'] as const;

const ZONES = Intl.supportedValuesOf('timeZone');

const HOURS = Array.from({ length: 25 }, (_, hour) => hour);

/** Monday first, as a week reads; 0 is Sunday, as the API counts. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

const hourText = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** A schedule that starts with `mode`: weekdays nine to six, in the member's time zone. */
const scheduleOf = (mode: ScheduleMode): Schedule => ({
  timeZone: localTimeZone() ?? 'UTC',
  days: [1, 2, 3, 4, 5],
  startHour: 9,
  endHour: 18,
  mode,
});

type RowProps = { schedule: Schedule; onChange: (schedule: Schedule) => void };

/** The business days, Monday first; one tapped goes in or out. */
const DaysRow = ({ schedule, onChange }: RowProps) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  return (
    <ToggleGroup
      multiple
      value={schedule.days.map(String)}
      onValueChange={(picked) => onChange({ ...schedule, days: picked.map(Number) })}
      variant="outline"
      size="sm"
      aria-label={t('agent-schedule-days', 'Business days')}
      className="mx-3 w-auto"
    >
      {WEEK.map((day) => (
        <ToggleGroup.Item key={day} value={String(day)} className="flex-1">
          {/* 4 January 1970 was a Sunday. */}
          {format.date(new Date(1970, 0, 4 + day), 'EEEEEE')}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup>
  );
};

/** One end of the business hours, before the other one. */
const HourSelect = ({ schedule, onChange, end }: RowProps & { end: 'startHour' | 'endHour' }) => {
  const { t } = useTranslation('frontline');
  const start = end === 'startHour';
  const label = start ? t('agent-schedule-from', 'From') : t('agent-schedule-to', 'To');

  const options = HOURS.filter((hour) =>
    start ? hour < schedule.endHour : hour > schedule.startHour,
  );

  return (
    <Select
      value={String(schedule[end])}
      onValueChange={(next) => {
        if (typeof next === 'string') onChange({ ...schedule, [end]: Number(next) });
      }}
    >
      <Select.Trigger variant="field" aria-label={label} className="min-w-0 flex-1">
        <Select.Value>{hourText(schedule[end])}</Select.Value>
      </Select.Trigger>
      <Select.Content>
        {options.map((hour) => (
          <Select.Item key={hour} value={String(hour)}>
            {hourText(hour)}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
};

/** The time zone the business hours are in. */
const ZoneRow = ({ schedule, onChange }: RowProps) => {
  const { t } = useTranslation('frontline');
  const label = t('agent-schedule-zone', 'Time zone');

  return (
    <PanelField icon={IconWorld} label={label} cell={false}>
      <Select
        value={schedule.timeZone}
        onValueChange={(next) => {
          if (typeof next === 'string') onChange({ ...schedule, timeZone: next });
        }}
      >
        <Select.Trigger variant="field" aria-label={label}>
          <Select.Value />
        </Select.Trigger>
        <Select.Content>
          {ZONES.map((zone) => (
            <Select.Item key={zone} value={zone}>
              {zone} ({zoneOffset(zone)})
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
    </PanelField>
  );
};

/** Business days and hours, and the time zone they are in. */
const BusinessHours = (props: RowProps) => {
  const { t } = useTranslation('frontline');

  return (
    <>
      <DaysRow {...props} />
      <PanelField icon={IconClock} label={t('agent-schedule-hours', 'Business hours')} cell={false}>
        <span className="flex min-w-0 items-center gap-1">
          <HourSelect {...props} end="startHour" />
          <HourSelect {...props} end="endHour" />
        </span>
      </PanelField>
      <ZoneRow {...props} />
    </>
  );
};

/**
 * When the agent works: always, only outside business hours, or only within them; people answer
 * the rest. Each pick saves at once.
 */
export const AgentScheduleRows = ({
  schedule,
  onChange,
}: {
  schedule: Schedule | null;
  onChange: (schedule: Schedule | null) => void;
}) => {
  const { t } = useTranslation('frontline');
  const label = t('agent-schedule', 'Works');

  const names: Record<(typeof CHOICES)[number], string> = {
    always: t('agent-schedule-always', 'Always'),
    after_hours: t('agent-schedule-after-only', 'After hours only'),
    business_hours: t('agent-schedule-business-only', 'Business hours only'),
  };

  return (
    <>
      <PanelField icon={IconCalendarTime} label={label} cell={false}>
        <Select
          value={schedule?.mode ?? ALWAYS}
          onValueChange={(next) => {
            if (next === ALWAYS) onChange(null);

            if (next === 'after_hours' || next === 'business_hours')
              onChange(schedule ? { ...schedule, mode: next } : scheduleOf(next));
          }}
        >
          <Select.Trigger variant="field" aria-label={label}>
            <Select.Value>{names[schedule?.mode ?? ALWAYS]}</Select.Value>
          </Select.Trigger>
          <Select.Content>
            {CHOICES.map((value) => (
              <Select.Item key={value} value={value}>
                {names[value]}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </PanelField>
      {schedule && <BusinessHours schedule={schedule} onChange={onChange} />}
    </>
  );
};

import { TZDateMini } from '@date-fns/tz';
import { DatePicker, Input, Select } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import type { Look } from './look.ts';
import { type Period, usePeriodNames, useReportZone } from './period.ts';

export type PeriodLook = Pick<Look, 'period' | 'from' | 'to'>;

const twoDigits = (value: number) => String(value).padStart(2, '0');

/** A date's time of day as a time input holds it, `HH:mm`. */
const timeOf = (date: Date) => `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;

/** The DatePicker reads browser-local calendar fields. */
const calendarDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

type Selection = {
  look: PeriodLook;
  change: (patch: Partial<PeriodLook>) => void;
};

const CustomRange = ({ look, change }: Selection) => {
  const { t } = useTranslation('frontline');
  const zone = useReportZone();
  const from = look.from && new TZDateMini(look.from, zone);
  const to = look.to && new TZDateMini(look.to, zone);

  const lastDay = to && new TZDateMini(to.getTime() - 1, zone);

  const atTime = (date: Date, time: string) => {
    const [hour = 0, minute = 0] = time.split(':').map(Number);

    return new Date(
      new TZDateMini(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute, zone),
    );
  };

  return (
    <>
      <DatePicker
        mode="range"
        variant="outline"
        aria-label={t('custom-period', 'Custom')}
        value={from && lastDay ? { from: calendarDay(from), to: calendarDay(lastDay) } : undefined}
        onChange={(dates) => {
          if (dates && !(dates instanceof Date) && !Array.isArray(dates) && dates.from && dates.to)
            // Whole days, until a time narrows them.
            change({ from: atTime(dates.from, '00:00'), to: atTime(dates.to, '24:00') });
        }}
      />
      {from && to && lastDay && (
        <>
          <Input
            type="time"
            aria-label={t('period-from-time', 'From time')}
            value={timeOf(from)}
            onChange={({ target }) => target.value && change({ from: atTime(from, target.value) })}
          />
          <Input
            type="time"
            aria-label={t('period-to-time', 'To time')}
            value={timeOf(to)}
            onChange={({ target }) =>
              target.value &&
              change({
                to: atTime(lastDay, target.value === '00:00' ? '24:00' : target.value),
              })
            }
          />
        </>
      )}
    </>
  );
};

/**
 * A card's or the page header's period: one of `periods`, every period unless it names some, or
 * a custom range of days picked on a calendar, narrowed by a time.
 */
export const PeriodPick = ({
  look,
  change,
  periods: offered,
  compact = true,
}: Selection & {
  periods?: readonly Period[];
  /** The card's small trigger; the header's is full height. */
  compact?: boolean;
}) => {
  const { t } = useTranslation('frontline');
  const names = usePeriodNames();
  const periods = offered ?? Object.keys(names).filter((key): key is Period => key in names);

  return (
    <span className="flex items-center gap-1">
      <Select
        value={look.period}
        onValueChange={(value) => {
          const period = periods.find((key) => key === value);

          if (period) change({ period });
        }}
      >
        <Select.Trigger
          className={compact ? 'h-7 w-auto' : 'w-auto'}
          aria-label={t('report-period', 'Period')}
        >
          <Select.Value>{names[look.period]}</Select.Value>
        </Select.Trigger>
        <Select.Content>
          {periods.map((period) => (
            <Select.Item key={period} value={period}>
              {names[period]}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
      {look.period === 'custom' && <CustomRange look={look} change={change} />}
    </span>
  );
};

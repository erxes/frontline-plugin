import { TZDateMini } from '@date-fns/tz';
import { DatePicker, Input, Select } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Look } from './look.ts';
import { minuteEnd, type Period, rangeOf, usePeriodNames, useReportZone } from './period.ts';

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
  const [start, setStart] = useState<Date>();
  const from = look.from && new TZDateMini(look.from, zone);
  const to = look.to && new TZDateMini(look.to, zone);

  const lastDay = to && new TZDateMini(to.getTime() - 1, zone);
  const range = from && lastDay ? { from: calendarDay(from), to: calendarDay(lastDay) } : undefined;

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
        defaultMonth={range?.to}
        clearable={!!start}
        popoverContentProps={{
          finalFocus: () => {
            setStart(undefined);

            return true;
          },
        }}
        value={start ? { from: start } : range}
        onChange={(dates) => {
          if (dates instanceof Date || Array.isArray(dates)) return;
          setStart(dates?.to ? undefined : dates?.from);

          if (dates?.from && dates.to)
            // Whole days, until a time narrows them.
            change({ from: atTime(dates.from, '00:00'), to: atTime(dates.to, '24:00') });
        }}
      />
      {!start && from && to && lastDay && (
        <>
          <Input
            type="time"
            className="w-auto"
            aria-label={t('period-from-time', 'From time')}
            value={timeOf(from)}
            onChange={({ target }) => target.value && change({ from: atTime(from, target.value) })}
          />
          <Input
            type="time"
            className="w-auto"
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

const ALL_TIME = 'all-time';

/** Page and card periods share the same presets and custom bounds. */
export const PeriodPick = ({
  look,
  change,
  onAllTime,
  compact = true,
}: Omit<Selection, 'look'> & {
  /** Null for all time. */
  look: PeriodLook | null;
  /** Offers all time above the presets. */
  onAllTime?: () => void;
  /** The card's small trigger; the header's is full height. */
  compact?: boolean;
}) => {
  const { t } = useTranslation('frontline');
  const names = usePeriodNames();
  const zone = useReportZone();
  const periods = Object.keys(names).filter((key): key is Period => key in names);

  const allTime = t('all-time', 'All time');

  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      <Select
        value={look?.period ?? ALL_TIME}
        onValueChange={(value) => {
          const period = periods.find((key) => key === value);

          if (value === ALL_TIME) onAllTime?.();
          else if (period === 'custom' && look?.period !== 'custom')
            change({ period, ...rangeOf(look?.period ?? '30', minuteEnd(), zone) });
          else if (period) change({ period });
        }}
      >
        <Select.Trigger
          className={compact ? 'h-7 w-auto' : 'w-auto'}
          aria-label={t('report-period', 'Period')}
        >
          <Select.Value>{look ? names[look.period] : allTime}</Select.Value>
        </Select.Trigger>
        <Select.Content>
          {onAllTime && <Select.Item value={ALL_TIME}>{allTime}</Select.Item>}
          {periods.map((period) => (
            <Select.Item key={period} value={period}>
              {names[period]}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
      {look?.period === 'custom' && <CustomRange look={look} change={change} />}
    </span>
  );
};

import { TZDateMini } from '@date-fns/tz';
import { localTimeZone, useHostSession, useFormat } from 'erxes-ui';
import { useSyncExternalStore } from 'react';
import type { InferClientInputs } from '@orpc/client';
import type { Client } from '@frontline/api';
import { useTranslation } from 'react-i18next';

/** What a report card or saved chart holds besides its name, as the API keeps a chart. */
type ChartInput = InferClientInputs<Client>['reports']['charts']['create'];

export type Period = ChartInput['period'];

export type Visual = ChartInput['visual'];

export type Section = ChartInput['section'];

export const useReportZone = () =>
  useHostSession()?.organization.timezone || localTimeZone() || 'UTC';

/** Show list and export timestamps in the same zone as the report's days. */
export const useReportDate = () => {
  const format = useFormat();
  const zone = useReportZone();

  return (date: Date | null) =>
    date ? format.date(new TZDateMini(date, zone), 'yyyy-MM-dd HH:mm') : '';
};

const everyFewSeconds = (tick: () => void) => {
  const timer = setInterval(tick, 10_000);

  return () => clearInterval(timer);
};

/** The end of the current minute, so what happened seconds ago counts. */
export const minuteEnd = () => {
  const end = new Date();

  end.setSeconds(60, 0);

  return end.getTime();
};

/** Resolve preset days in the office zone. The picker already converted custom bounds. */
export const rangeOf = (
  period: Period,
  now: number,
  timeZone: string,
  custom?: { from: Date | null; to: Date | null },
) => {
  const today = new TZDateMini(now - 1, timeZone);
  const end = new Date(now);

  const start = (day: number, month = today.getMonth()) =>
    new Date(new TZDateMini(today.getFullYear(), month, day, timeZone));

  const day = today.getDate();
  const monday = day - ((today.getDay() + 6) % 7);

  switch (period) {
    case '7':
    case '30':
    case '90':
      return { from: start(day + 1 - Number(period)), to: end };
    case 'today':
      return { from: start(day), to: end };
    case 'yesterday':
      return { from: start(day - 1), to: start(day) };
    case 'this-week':
      return { from: start(monday), to: end };
    case 'last-week':
      return { from: start(monday - 7), to: start(monday) };
    case 'this-month':
      return { from: start(1), to: end };
    case 'last-month':
      return { from: start(1, today.getMonth() - 1), to: start(1) };
    case 'this-year':
      return { from: start(1, 0), to: end };
    case 'last-year':
      return { from: start(1, -12), to: start(1, 0) };
    case 'custom':
      return custom?.from && custom.to
        ? { from: custom.from, to: custom.to }
        : { from: start(day - 29), to: end };
  }
};

export const useReportRange = (period: Period, custom?: { from: Date | null; to: Date | null }) => {
  const timeZone = useReportZone();
  const now = useSyncExternalStore(everyFewSeconds, minuteEnd);

  return { ...rangeOf(period, now, timeZone, custom), timeZone };
};

/** Each period's name, in the order the menu lists them; a period added to the API fails here. */
export const usePeriodNames = () => {
  const { t } = useTranslation('frontline');

  return {
    '7': t('last-days', 'Last {{count}} days', { count: 7 }),
    '30': t('last-days', 'Last {{count}} days', { count: 30 }),
    '90': t('last-days', 'Last {{count}} days', { count: 90 }),
    today: t('today', 'Today'),
    yesterday: t('yesterday', 'Yesterday'),
    'this-week': t('this-week', 'This week'),
    'last-week': t('last-week', 'Last week'),
    'this-month': t('this-month', 'This month'),
    'last-month': t('last-month', 'Last month'),
    'this-year': t('this-year', 'This year'),
    'last-year': t('last-year', 'Last year'),
    custom: t('custom-period', 'Custom'),
  } satisfies Record<Period, string>;
};

import { toIsoDay, useFormat } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/** The day a run of messages was sent: Today, Yesterday or its date. */
export const DayDivider = ({ date }: { date: Date }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const day = toIsoDay(date);
  // The day the thread opened, read once, so the label holds still while it stays open.
  const [today] = useState(() => new Date());
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);

  const label =
    day === toIsoDay(today)
      ? t('today', 'Today')
      : day === toIsoDay(yesterday)
        ? t('yesterday', 'Yesterday')
        : format.date(date);

  // A label on the rule, not between two lines of text, so a day reads at a glance in a long thread.
  return (
    <div className="mt-5 mb-1 flex items-center gap-3">
      <hr className="flex-1" />
      <span className="rounded-full border bg-background px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
        {label}
      </span>
      <hr className="flex-1" />
    </div>
  );
};

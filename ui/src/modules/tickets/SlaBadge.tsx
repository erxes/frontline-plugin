import { useMinute } from '~/shared/hooks.ts';
import { useSpanText } from '~/shared/spanText.ts';
import { Badge, Tooltip, useFormat } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { type SlaState, type TicketRow, useSlaNames } from './queries.ts';

const badges = {
  cancelled: 'muted',
  archived: 'muted',
  due: 'muted',
  overdue: 'destructive',
  met: 'success',
  missed: 'warning',
} as const satisfies Record<SlaState, string>;

const running = (state: SlaState | null) => state === 'due' || state === 'overdue';

/**
 * One SLA clock in words: how long is left or how late it is while it runs, its outcome once it
 * stopped, the exact time it is due, and how it reads. Nothing for a clock the pipeline doesn't
 * keep.
 */
export const useSlaClock = (state: SlaState | null, due: Date | null) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const span = useSpanText();
  const names = useSlaNames();
  const now = useMinute(due && running(state) ? due.getTime() : null);

  if (!state || !due) return null;

  const delta = due.getTime() - now;
  const late = delta <= 0 || state === 'overdue';
  const time = span(Math.abs(delta) / 1000);

  return {
    variant: badges[running(state) ? (late ? 'overdue' : 'due') : state],
    text: running(state)
      ? late
        ? t('sla-late', '{{time}} overdue', { time })
        : t('sla-left', '{{time}} left', { time })
      : names[state],
    exact: t('sla-due-at', 'Due {{at}}', { at: format.date(due, 'PP HH:mm:ss XXX') }),
  };
};

const SlaStateBadge = ({ state, due, label }: { state: SlaState; due: Date; label: string }) => {
  const clock = useSlaClock(state, due);

  if (!clock) return null;

  return (
    <Tooltip.Provider>
      <Tooltip>
        <Tooltip.Trigger
          render={
            <Badge tabIndex={0} variant={clock.variant}>
              {label} {clock.text}
            </Badge>
          }
        />
        <Tooltip.Content>{clock.exact}</Tooltip.Content>
      </Tooltip>
    </Tooltip.Provider>
  );
};

/** Show the earliest active deadline, then the final outcome. */
export const SlaBadge = ({ ticket }: { ticket: TicketRow }) => {
  const { t } = useTranslation('frontline');

  const clocks = [
    {
      state: ticket.firstResponseSla,
      due: ticket.firstResponseDueAt,
      label: t('first-response', 'First response'),
    },
    {
      state: ticket.resolutionSla,
      due: ticket.resolutionDueAt,
      label: t('resolution', 'Resolution'),
    },
  ];

  const shown =
    clocks
      .filter((clock) => running(clock.state))
      .toSorted((a, b) => Number(a.due) - Number(b.due))[0] ??
    clocks.find((clock) => clock.state === 'missed') ??
    clocks.findLast((clock) => clock.state);

  return shown?.state && shown.due ? (
    <SlaStateBadge state={shown.state} due={shown.due} label={shown.label} />
  ) : null;
};

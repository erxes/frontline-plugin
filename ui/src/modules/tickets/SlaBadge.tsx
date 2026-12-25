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

export const SlaStateBadge = ({
  state,
  due,
  label,
}: {
  state: SlaState;
  due: Date;
  label?: string;
}) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const span = useSpanText();
  const names = useSlaNames();
  const now = useMinute(running(state) ? due.getTime() : null);
  const delta = due.getTime() - now;
  const late = delta <= 0 || state === 'overdue';
  const display = running(state) ? (late ? 'overdue' : 'due') : state;
  const time = span(Math.abs(delta) / 1000);

  const text = running(state)
    ? late
      ? t('sla-late', '{{time}} overdue', { time })
      : t('sla-left', '{{time}} left', { time })
    : names[state];

  const exact = t('sla-due-at', 'Due {{at}}', {
    at: format.date(due, 'PP HH:mm:ss XXX'),
  });

  return (
    <Tooltip.Provider>
      <Tooltip>
        <Tooltip.Trigger
          render={
            <Badge tabIndex={0} variant={badges[display]}>
              {label} {text}
            </Badge>
          }
        />
        <Tooltip.Content>{exact}</Tooltip.Content>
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

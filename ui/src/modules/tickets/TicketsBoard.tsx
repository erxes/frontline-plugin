import { IconCalendarPlus } from '@tabler/icons-react';
import { Board, type BoardMove, useFormat, useOpenRecord } from 'erxes-ui';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { TICKET_TYPE } from '~/plugin.ts';
import { SlaBadge } from './SlaBadge.tsx';
import { PriorityCell, StatusCell, TicketMenu, TicketNumber } from './TicketCells.tsx';
import { AssigneeRowPicker, TargetDateRowPicker } from './TicketRowCells.tsx';
import { TicketTagCell } from './TicketLinks.tsx';
import { TicketPropertyBadges } from './TicketProperties.tsx';
import { usePipelineStatuses } from './TicketList.tsx';
import {
  type TicketRow,
  type TicketRowActions,
  useColumnTickets,
  useTicketRowActions,
} from './queries.ts';

type Status = ReturnType<typeof usePipelineStatuses>[number];

/** Only the title starts a drag. The footer owns its mouse, touch and keyboard events. */
const TicketCard = ({ ticket, act }: { ticket: TicketRow; act: TicketRowActions }) => {
  const format = useFormat();
  const { t } = useTranslation('frontline');
  const { open } = useOpenRecord();

  return (
    <Board.Card
      id={ticket.id}
      title={ticket.name}
      onOpen={() => open({ contentType: TICKET_TYPE, contentId: ticket.id })}
      footer={
        <div
          className="flex min-w-0 cursor-default flex-col gap-1 text-xs"
          role="toolbar"
          tabIndex={-1}
          aria-label={ticket.name}
          onMouseDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <TicketNumber number={ticket.number} />
          <div className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 flex-1">
              <StatusCell ticket={ticket} act={act} />
            </span>
            <PriorityCell ticket={ticket} act={act} />
          </div>
          <TicketTagCell ticket={ticket} act={act} />
          <TicketPropertyBadges ticket={ticket} />
          <div className="flex items-center gap-1">
            <SlaBadge ticket={ticket} />
            <span className="ml-auto" />
            <AssigneeRowPicker ticket={ticket} act={act} />
            <TicketMenu ticket={ticket} act={act} />
          </div>
          <div className="group/list-row flex items-center justify-between text-muted-foreground">
            <span className="flex items-center gap-1">
              <IconCalendarPlus className="size-3.5" aria-label={t('created-at', 'Created at')} />
              {format.date(ticket.createdAt)}
            </span>
            <TargetDateRowPicker ticket={ticket} act={act} />
          </div>
        </div>
      }
    >
      <span className="line-clamp-2 text-sm font-medium">{ticket.name}</span>
    </Board.Card>
  );
};

/** One status's tickets, a page at a time as it scrolls, with how many it holds. */
const StatusColumn = memo(function StatusColumn({ status }: { status: Status }) {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const column = useColumnTickets(status.id);
  const act = useTicketRowActions();

  return (
    <Board.Column
      id={status.id}
      title={status.name}
      color={status.color ?? undefined}
      count={column.totalCount ?? '·'}
      add={
        status.canMove
          ? {
              label: t('add-ticket-to', 'Add a ticket to {{status}}', { status: status.name }),
              onClick: () =>
                openNew(TICKET_TYPE, { pipelineId: status.pipelineId, statusId: status.id }),
            }
          : undefined
      }
      loading={column.isPending}
      error={column.error?.message}
      empty={t('no-tickets-in-status', 'No tickets here')}
      pages={column}
    >
      {column.rows.map((ticket) => (
        <TicketCard key={ticket.id} ticket={ticket} act={act} />
      ))}
    </Board.Column>
  );
});

/**
 * The shown pipeline's tickets in a column per status, each its own paged list under the same
 * filter and sort as the other displays. A dropped card lands in its new column at once and moves
 * there; one the status refuses goes back with the refusal.
 */
export const TicketsBoard = () => {
  const statuses = usePipelineStatuses();
  const act = useTicketRowActions();

  const move = ({ id, columnId, fromColumnId }: BoardMove) => {
    if (
      columnId !== fromColumnId &&
      [columnId, fromColumnId].every((target) =>
        statuses.some((status) => status.id === target && status.canMove),
      )
    )
      act.edit(id, { statusId: columnId });
  };

  return (
    <Board onMove={move}>
      {statuses.map((status) => (
        <StatusColumn key={status.id} status={status} />
      ))}
    </Board>
  );
};

import { Button, PanelSection } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useChoices } from '@/tickets/queries.ts';
import { TicketRecordRow } from '@/tickets/TicketRecordRow.tsx';
import { RecordRows } from '~/shared/RecordRows.tsx';
import { useConversationTickets } from './ConversationTickets.tsx';

/** The conversation's tickets, newest first. A refused or unavailable list can be asked again. */
export const LinkedTickets = ({ conversationId }: { conversationId: string }) => {
  const { t } = useTranslation('frontline');
  const query = useConversationTickets(conversationId);
  const statuses = new Map(useChoices().statuses.map((status) => [status.id, status]));

  if (!query.isEnabled) return null;

  return (
    <PanelSection title={t('tickets', 'Tickets')}>
      {query.error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          {t('tickets-unavailable', 'Could not load tickets')}
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t('try-again', 'Try again')}
          </Button>
        </div>
      ) : (
        <RecordRows
          loading={query.isPending}
          empty={query.data?.tickets.length === 0}
          none={t('no-tickets-yet', 'No tickets yet')}
        >
          {query.data?.tickets.toReversed().map((ticket) => (
            <TicketRecordRow
              key={ticket.id}
              ticket={ticket}
              status={statuses.get(ticket.statusId)}
            />
          ))}
        </RecordRows>
      )}
    </PanelSection>
  );
};

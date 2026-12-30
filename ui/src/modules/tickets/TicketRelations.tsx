import { IconPlus } from '@tabler/icons-react';
import { type QueryClient, useInfiniteQuery } from '@tanstack/react-query';
import { Button, type TRecordContacts, useOpenRecord } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { TICKET_TYPE } from '~/plugin.ts';
import { RecordRows, TabBody } from '~/shared/RecordRows.tsx';
import { TicketRecordRow } from './TicketRecordRow.tsx';
import { ticketOptions, useChoices } from './queries.ts';
import { usePaged, pageOptions, type PageParam } from '~/shared/paging.ts';
import { LoadPage } from '~/shared/List.tsx';

/**
 * A ticket's customer and company, as core's relation tabs take them (`contacts` in config),
 * from the ticket its panel reads.
 */
export const ticketContacts = async (queryClient: QueryClient, id: string) => {
  const ticket = await queryClient.query(ticketOptions(id));

  return {
    customerIds: ticket.customerId ? [ticket.customerId] : [],
    companyIds: ticket.companyId ? [ticket.companyId] : [],
  };
};

/** The ticket's pipeline, which says what its field groups apply to (`properties` in config). */
export const ticketAppliesTo = async (queryClient: QueryClient, id: string) => ({
  pipeline: [(await queryClient.query(ticketOptions(id))).pipelineId],
});

/** The pipelines a ticket field group can be limited to, as core's Properties settings list them. */
export const pipelineLimits = async () =>
  (await orpc.pipelines.choices.call()).pipelines.map(({ id, name }) => ({
    value: id,
    label: name,
  }));

const anyOf = (path: string, ids: string[]) =>
  ids.length > 0 ? [{ path, op: 'in' as const, value: ids }] : [];

/** The member's tickets about these customers or companies, active and archived, newest first. */
const useContactTickets = ({ customerIds, companyIds }: TRecordContacts) => {
  const filter = {
    match: 'all',
    rules: [
      { path: 'subject.state', op: 'in', value: ['active', 'archived'] },
      {
        match: 'any',
        rules: [
          ...anyOf('subject.customerId', customerIds),
          ...anyOf('subject.companyId', companyIds),
        ],
      },
    ],
  };

  return usePaged(
    useInfiniteQuery({
      ...orpc.tickets.list.infiniteOptions({
        input: ({ cursor }: PageParam) => ({
          filter: JSON.stringify(filter),
          sort: 'createdAt',
          cursor,
        }),
        ...pageOptions,
      }),
      enabled: customerIds.length + companyIds.length > 0,
    }),
    (page) => page.tickets,
  );
};

/**
 * The Tickets tab on a customer's, company's or ecommerce order's panel: a button that starts a
 * ticket for its customer, then the member's tickets about its customers and companies, each a
 * link to it.
 */
export const TicketRelations = (contacts: TRecordContacts) => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const statuses = new Map(useChoices().statuses.map((status) => [status.id, status]));
  const tickets = useContactTickets(contacts);

  return (
    <TabBody>
      <Button
        variant="outline"
        className="self-start"
        onClick={() => openNew(TICKET_TYPE, { customerId: contacts.customerIds[0] ?? '' })}
      >
        <IconPlus />
        {t('create-ticket', 'Create ticket')}
      </Button>
      <LoadPage paging={tickets} newer />
      <RecordRows
        loading={tickets.isLoading}
        error={tickets.error}
        empty={tickets.rows.length === 0}
        none={t('no-tickets-yet', 'No tickets yet')}
      >
        {tickets.rows.map((ticket) => (
          <TicketRecordRow key={ticket.id} ticket={ticket} status={statuses.get(ticket.statusId)} />
        ))}
      </RecordRows>
      <LoadPage paging={tickets} />
    </TabBody>
  );
};

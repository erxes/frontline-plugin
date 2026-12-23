import { memberQueries } from '@erxes/core-contract/client';
import { IconTicket } from '@tabler/icons-react';
import {
  Button,
  DisplayMenu,
  ListFilter,
  PageContainer,
  RecordList,
  useListDisplay,
  useListFilterParams,
  useOpenRecord,
  ViewBar,
} from 'erxes-ui';
import { useQueryState } from 'nuqs';
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { TICKET_TYPE } from '~/plugin.ts';
import { useChannelScope } from '~/shared/channelScope.ts';
import { AppHeader } from '~/shared/Header.tsx';
import { CreateButton, ListEmpty } from '~/shared/List.tsx';
import {
  channelTicketsPath,
  listParamsOf,
  PIPELINE_PARAM,
  ticketsPath,
} from '~/shared/listPath.ts';
import { QueryBoundary } from '~/shared/QueryBoundary.tsx';
import { SelectionBar } from '~/shared/Records.tsx';
import { TicketBulkActions } from './TicketBulkActions.tsx';
import { ticketTags } from './TicketLinks.tsx';
import { SortMenu, useTicketFields } from './TicketFilter.tsx';
import { TicketList } from './TicketList.tsx';
import { TicketsBoard } from './TicketsBoard.tsx';
import { TicketsTable } from './TicketsTable.tsx';
import {
  useShownPipeline,
  useTicketCount,
  useTicketPipeline,
  useTickets,
  useTicketSort,
} from './queries.ts';

const LIST = 'frontline-tickets';

/** Grouped by status first, as the old list; the board and table show the same tickets. */
const DISPLAYS = ['list', 'board', 'table'] as const;

/** The address can change before the router commits the next pipeline, including on Back. */
const onNavigation = (notify: () => void) => {
  window.navigation?.addEventListener('currententrychange', notify);
  window.addEventListener('popstate', notify);

  return () => {
    window.navigation?.removeEventListener('currententrychange', notify);
    window.removeEventListener('popstate', notify);
  };
};

/** Only this result set owns the selection. Paging and opening a ticket keep the same key. */
const useTicketScope = (pipelineId?: string) => {
  const { pathname } = useLocation();
  const [picked] = useQueryState(PIPELINE_PARAM);
  const { filter, search } = useListFilterParams();
  const [sort] = useTicketSort();
  const address = useSyncExternalStore(onNavigation, () => location.pathname + location.search);
  const { pipeline, params } = listParamsOf(address);

  if (
    pathname !== location.pathname ||
    picked !== pipeline ||
    filter !== params.filter ||
    search !== params.search
  )
    return null;

  return JSON.stringify([pathname, pipelineId, filter, search, sort]);
};

/** The page header, as core's breadcrumb draws it: Tickets, the shown pipeline, Create ticket. */
const TicketsHeader = ({
  pipeline,
  create,
}: {
  pipeline: ReturnType<typeof useTicketPipeline>;
  create: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const channelId = useChannelScope();
  const path = (id: string) => (channelId ? channelTicketsPath(channelId, id) : ticketsPath(id));

  return (
    <AppHeader
      icon={IconTicket}
      app={{ label: t('tickets', 'Tickets') }}
      levels={pipeline ? [{ label: pipeline.name, to: path(pipeline.id) }] : []}
    >
      <CreateButton
        allowed={Boolean(pipeline)}
        label={t('create-ticket', 'Create ticket')}
        onClick={create}
      />
    </AppHeader>
  );
};

type Shown = { pipeline: string; create: () => void };

/** A pipeline with no tickets the filter bar keeps. */
const NoTickets = ({ pipeline, create }: Shown) => {
  const { t } = useTranslation('frontline');

  return (
    <ListEmpty
      icon={<IconTicket />}
      title={t('no-tickets-in', 'No tickets in {{pipeline}} yet', { pipeline })}
      description={t('no-tickets-in-description', 'Create one here, or pick another pipeline.')}
      action={<Button onClick={create}>{t('create-ticket', 'Create ticket')}</Button>}
    />
  );
};

/**
 * The board or the list grouped by status: each status asks for its own tickets at once, beside
 * the count that says if any match.
 */
const StatusTickets = ({ board, ...shown }: Shown & { board: boolean }) => {
  if (useTicketCount() === 0) return <NoTickets {...shown} />;

  if (board) return <TicketsBoard />;

  return (
    <RecordList.Provider listId={LIST}>
      <TicketList />
    </RecordList.Provider>
  );
};

/** The shown pipeline's tickets in a table. It suspends until the first page is in. */
const TableTickets = (shown: Shown) => {
  const list = useTickets();
  const { rows: tickets } = list;

  if (tickets.length === 0) return <NoTickets {...shown} />;

  return (
    <TicketsTable tickets={tickets} paging={list}>
      <SelectionBar>
        {(selected, clear) => (
          <TicketBulkActions
            key={JSON.stringify(selected)}
            tickets={tickets.filter((ticket) => selected.includes(ticket.id))}
            clear={clear}
          />
        )}
      </SelectionBar>
    </TicketsTable>
  );
};

/** The tickets once the choices are in, or why there are none: no pipeline to file them under. */
const TicketsBody = ({
  display,
  create,
}: {
  display: (typeof DISPLAYS)[number];
  create: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const pipeline = useShownPipeline();

  if (!pipeline)
    return (
      <ListEmpty
        icon={<IconTicket />}
        title={t('no-tickets-yet', 'No tickets yet')}
        description={t('no-ticket-pipelines', 'A channel admin adds pipelines in its settings.')}
      />
    );

  if (display === 'table') return <TableTickets pipeline={pipeline.name} create={create} />;

  return <StatusTickets pipeline={pipeline.name} create={create} board={display === 'board'} />;
};

/**
 * One pipeline's tickets at a time, the one the sidebar picked, under core's list bar: the filter
 * (`F`) on every field the old page filtered by, Sort, and Display, which groups them by status,
 * lays them on a board or shows a table. A ticket opens in core's side panel; Create ticket
 * drafts one there, in the shown pipeline.
 */
export const TicketsPage = () => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const [display] = useListDisplay(LIST, DISPLAYS);
  const pipeline = useTicketPipeline();
  const create = () => openNew(TICKET_TYPE, { pipelineId: pipeline?.id });
  const scope = useTicketScope(pipeline?.id);

  return (
    <PageContainer>
      <TicketsHeader pipeline={pipeline} create={create} />
      <ViewBar allLabel={t('all-tickets', 'All tickets')}>
        <ListFilter
          id={LIST}
          fields={useTicketFields()}
          members={memberQueries}
          tags={ticketTags}
          totalCount={useTicketCount()}
        >
          <SortMenu />
          <DisplayMenu list={LIST} displays={DISPLAYS} />
        </ListFilter>
      </ViewBar>
      <QueryBoundary key={scope} fallback={<RecordList.Skeleton />}>
        {scope ? <TicketsBody display={display} create={create} /> : <RecordList.Skeleton />}
      </QueryBoundary>
    </PageContainer>
  );
};

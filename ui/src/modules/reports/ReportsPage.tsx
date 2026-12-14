import { DndContext, type DragEndEvent } from '@dnd-kit/core';
import { rectSortingStrategy, SortableContext, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { IconChartBar, IconRefresh } from '@tabler/icons-react';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, cn, PageContainer, ScrollArea } from 'erxes-ui';
import { useAtom } from 'jotai';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { PLUGIN } from '~/plugin.ts';
import { useListDrag } from '~/shared/drag.ts';
import { AppHeader } from '~/shared/Header.tsx';
import { CallStats } from './CallTiles.tsx';
import { CARDS, type CardSpec } from './cards.ts';
import { ConversationStats } from './ConversationTiles.tsx';
import { conversationLinks } from './conversationLinks.ts';
import { pagePeriod, type SavedChart, useLayout, useSavedCharts } from './look.ts';
import { MetaStats } from './MetaTiles.tsx';
import { useReportRange, type Section } from './period.ts';
import { PeriodPick, type PeriodLook } from './PeriodPick.tsx';
import { live } from './queries.ts';
import { RECORDS_KEY } from './records.ts';
import { type Placement, ReportCard } from './ReportCard.tsx';
import { useTicketLinks } from './ticketLinks.ts';
import { TicketStats } from './TicketTiles.tsx';
import { Tile } from './Tile.tsx';

export const REPORTS_PATH = `/${PLUGIN}/reports`;

/**
 * Each report page's address under `REPORTS_PATH`, the old pages' own: the conversations' is the
 * overview at its root.
 */
export const SECTION_PATHS = {
  conversations: REPORTS_PATH,
  tickets: `${REPORTS_PATH}/ticket`,
  meta: `${REPORTS_PATH}/facebook`,
  calls: `${REPORTS_PATH}/call`,
} satisfies Record<Section, string>;

/** Each report page's name, as the sidebar and the breadcrumb show it. */
export const useSectionNames = (): Record<Section, string> => {
  const { t } = useTranslation('frontline');

  return {
    conversations: t('frontline-overview', 'Overview'),
    tickets: t('ticket', 'Ticket'),
    meta: t('facebook-and-instagram', 'Facebook and Instagram'),
    calls: t('call-center', 'Call center'),
  };
};

/** Asks every report on the page again. */
const RefreshButton = () => {
  const { t } = useTranslation('frontline');
  const queryClient = useQueryClient();
  const fetching = useIsFetching({ queryKey: orpc.reports.key() }) > 0;

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={t('refresh', 'Refresh')}
      onClick={() => {
        void queryClient.invalidateQueries(
          { queryKey: orpc.reports.key() },
          { cancelRefetch: false },
        );
        void queryClient.invalidateQueries({ queryKey: RECORDS_KEY }, { cancelRefetch: false });
      }}
    >
      <IconRefresh className={fetching ? 'animate-spin' : undefined} />
    </Button>
  );
};

/**
 * The headline numbers' period: its bounds, today's to the current minute or a custom range's,
 * and the input of its reports.
 */
const useKpiInput = (period: PeriodLook) => {
  const range = useReportRange(period.period, period);

  return { range, input: live(range) };
};

type KpiProps = ReturnType<typeof useKpiInput>;

const ConversationKpis = ({ range, input }: KpiProps) => {
  return (
    <Tile query={useQuery(orpc.reports.conversations.queryOptions(input))}>
      {(report) => <ConversationStats report={report} links={conversationLinks(range, null)} />}
    </Tile>
  );
};

const TicketKpis = ({ range, input }: KpiProps) => {
  const links = useTicketLinks(range, null);

  return (
    <Tile query={useQuery(orpc.reports.tickets.queryOptions(input))}>
      {(report) => <TicketStats report={report} links={links} />}
    </Tile>
  );
};

const MetaKpis = ({ input }: KpiProps) => (
  <Tile query={useQuery(orpc.reports.meta.queryOptions(input))}>
    {(report) => <MetaStats report={report} />}
  </Tile>
);

const CallKpis = ({ input }: KpiProps) => (
  <Tile query={useQuery(orpc.reports.calls.queryOptions(input))}>
    {(report) => <CallStats report={report} />}
  </Tile>
);

/** Each page's headline numbers over the period of its header. */
const KPIS = {
  conversations: ConversationKpis,
  tickets: TicketKpis,
  meta: MetaKpis,
  calls: CallKpis,
} satisfies Record<Section, (props: KpiProps) => ReactNode>;

/** A card on the page's grid, dragged by its handle, half the width or all of it. */
const Placed = ({
  id,
  spec,
  chart,
  wide,
  onWide,
}: {
  id: string;
  spec: CardSpec;
  chart?: SavedChart;
  wide: boolean;
  onWide: (wide: boolean) => void;
}) => {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id,
  });

  const { t } = useTranslation('frontline');
  const placement: Placement = { wide, onWide, handle: { attributes, listeners } };

  return (
    <section
      ref={setNodeRef}
      aria-label={chart?.name ?? t(...spec.title)}
      style={{
        '--sortable-transform': CSS.Translate.toString(transform),
        '--sortable-transition': transition,
      }}
      className={cn(
        'sortable col-span-12 flex flex-col overflow-hidden rounded-xl border bg-background shadow-xs',
        !wide && 'lg:col-span-6',
        spec.draws === 'list' ? 'min-h-96' : 'min-h-72',
        isDragging && 'relative z-10 shadow-lg',
      )}
    >
      <ReportCard spec={spec} chart={chart} placement={placement} />
    </section>
  );
};

/**
 * A report page: its headline numbers, then its cards, the built-in ones and the charts members
 * saved, in the order and widths this member left them. Each card has its own period, filter and
 * look; a saved chart keeps them for everyone.
 */
export const ReportsPage = ({ section }: { section: Section }) => {
  const { t } = useTranslation('frontline');
  const names = useSectionNames();
  const [period, setPeriod] = useAtom(pagePeriod(section));
  const summary = useKpiInput(period);
  const saved = useSavedCharts(section).data ?? [];
  const specs = CARDS[section];
  const Kpis = KPIS[section];

  const cards = [
    ...specs.map((spec) => ({ id: spec.kind, wide: spec.wide, spec, chart: undefined })),
    ...saved.flatMap((chart) => {
      const spec = specs.find((one) => one.kind === chart.kind);

      return spec ? [{ id: `chart:${chart.id}`, wide: spec.wide, spec, chart }] : [];
    }),
  ];

  const byId = new Map(cards.map((card) => [card.id, card]));
  const { layout, move, widen } = useLayout(section, cards);

  const nameOf = (id: string | number) => {
    const card = byId.get(String(id));

    return card ? (card.chart?.name ?? t(...card.spec.title)) : '';
  };

  const drag = useListDrag(nameOf);

  const dragEnd = ({ active, over }: DragEndEvent) => {
    const from = layout.findIndex((card) => card.id === active.id);
    const to = layout.findIndex((card) => card.id === over?.id);

    if (from >= 0 && to >= 0 && from !== to) move(from, to);
  };

  return (
    <PageContainer>
      <AppHeader
        icon={IconChartBar}
        app={{ label: t('reports', 'Reports'), to: REPORTS_PATH }}
        levels={[{ label: names[section] }]}
      >
        <RefreshButton />
      </AppHeader>
      <ScrollArea>
        <div className="flex w-full flex-col gap-4 p-4">
          <section
            aria-label={t('report-summary', 'Summary')}
            className="rounded-xl border bg-background shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
              <span className="text-xs text-muted-foreground">{summary.range.timeZone}</span>
              <PeriodPick
                look={period}
                compact={false}
                change={(patch) => setPeriod({ ...period, ...patch })}
              />
            </div>
            <Kpis {...summary} />
          </section>
          <DndContext {...drag} modifiers={[]} onDragEnd={dragEnd}>
            <SortableContext items={layout.map((card) => card.id)} strategy={rectSortingStrategy}>
              <div className="grid grid-cols-12 gap-4">
                {layout.flatMap((placed) => {
                  const card = byId.get(placed.id);

                  return card
                    ? [
                        <Placed
                          key={placed.id}
                          id={placed.id}
                          spec={card.spec}
                          chart={card.chart}
                          wide={placed.wide}
                          onWide={(wide) => widen(placed.id, wide)}
                        />,
                      ]
                    : [];
                })}
              </div>
            </SortableContext>
          </DndContext>
        </div>
      </ScrollArea>
    </PageContainer>
  );
};

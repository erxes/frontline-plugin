import { DndContext, type DragEndEvent } from '@dnd-kit/core';
import { rectSortingStrategy, SortableContext, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useQuery } from '@tanstack/react-query';
import { cn } from 'erxes-ui';
import { useAtom } from 'jotai';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { useListDrag } from '~/shared/drag.ts';
import { CallStats } from './CallTiles.tsx';
import { CARDS, type CardSpec } from './cards.ts';
import { ConversationStats } from './ConversationTiles.tsx';
import { conversationLinks } from './conversationLinks.ts';
import { pagePeriod, type SavedChart, useLayout, useSavedCharts } from './look.ts';
import { MetaStats } from './MetaTiles.tsx';
import { useReportRange, type Section } from './period.ts';
import type { PeriodLook } from './PeriodPick.tsx';
import { live } from './queries.ts';
import { type Placement, ReportCard } from './ReportCard.tsx';
import { REPORTS_PATH, ReportFrame, SummaryCard } from './ReportFrame.tsx';
import { useTicketLinks } from './ticketLinks.ts';
import { TicketStats } from './TicketTiles.tsx';
import { Tile } from './Tile.tsx';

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
    <ReportFrame name={names[section]}>
      <SummaryCard timeZone={summary.range.timeZone} period={period} setPeriod={setPeriod}>
        <Kpis {...summary} />
      </SummaryCard>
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
    </ReportFrame>
  );
};

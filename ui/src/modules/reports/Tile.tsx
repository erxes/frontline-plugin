import type { UseQueryResult } from '@tanstack/react-query';
import {
  addPluginStyles,
  cn,
  Skeleton,
  storedFamily,
  Table,
  ToggleGroup,
  Tooltip,
  useFormat,
} from 'erxes-ui';
import { useAtom } from 'jotai';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { PLUGIN } from '~/plugin.ts';
import { RetryButton } from '~/shared/List.tsx';
import { useReportRange } from './period.ts';
import css from './styles.css?inline';
import { type PickState, TilePick } from './TilePick.tsx';

addPluginStyles(`${PLUGIN}:reports`, css);

/** The periods a tile offers, in days back from now. */
const PERIODS = ['7', '30', '90'] as const;

type Period = (typeof PERIODS)[number];

const isPeriod = (value: string | undefined): value is Period =>
  PERIODS.some((period) => period === value);

/** Each tile's period, by its widget name, kept in this browser. */
const tilePeriod = storedFamily({
  key: `${PLUGIN}:tile-period`,
  schema: z.enum(PERIODS),
  initial: '30',
});

/**
 * The last 30, 7 or 90 calendar days, today's to the end of the current minute, in the office's
 * time zone, so a dashboard left open keeps counting and a list of the same days shows the same
 * tickets; the tile named `tile` keeps its pick. Tiles on the same period share one request.
 */
export const usePeriod = (tile: string) => {
  const [days, setDays] = useAtom(tilePeriod(tile));

  return { days, setDays, range: useReportRange(days) };
};

type PeriodState = ReturnType<typeof usePeriod>;

/** 7d, 30d or 90d, pressed one at a time. */
const PeriodToggle = ({ days, setDays }: PeriodState) => {
  const { t } = useTranslation('frontline');

  return (
    <ToggleGroup
      value={[days]}
      onValueChange={([value]) => {
        if (isPeriod(value)) setDays(value);
      }}
      size="sm"
      variant="outline"
      aria-label={t('report-period', 'Period')}
    >
      {PERIODS.map((period) => (
        <ToggleGroup.Item
          key={period}
          value={period}
          title={t('last-days', 'Last {{count}} days', { count: Number(period) })}
        >
          {t('days-short', '{{count}}d', { count: Number(period) })}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup>
  );
};

/**
 * A report tile's body under core's header: what it counts, a pipeline or channel, and the period
 * toggle, then the report once it loads, a skeleton before, or the API's message when it fails,
 * such as a missing permission.
 */
export const Tile = <Report,>({
  period,
  pick,
  query,
  tall,
  children,
}: {
  /** None for a tile that counts what holds now. */
  period?: PeriodState;
  pick?: PickState;
  query: UseQueryResult<Report>;
  /** Holds the height of a taller report while it loads. */
  tall?: boolean;
  children: (report: Report) => ReactNode;
}) => (
  <div className="flex h-full flex-col gap-3 p-3">
    <div className="flex flex-wrap items-center justify-end gap-2 empty:hidden">
      {period && (
        <span className="mr-auto text-xs text-muted-foreground">{period.range.timeZone}</span>
      )}
      {pick && <TilePick pick={pick} />}
      {period && <PeriodToggle {...period} />}
    </div>
    {query.error ? (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-sm text-destructive-text">{query.error.message}</p>
        <RetryButton error={query.error} retry={() => query.refetch({ cancelRefetch: false })} />
      </div>
    ) : query.data === undefined ? (
      <Skeleton className={tall ? 'h-44' : 'h-24'} />
    ) : (
      children(query.data)
    )}
  </div>
);

/** A number that opens the list of what it counts, when `to` names one; `label` names what. */
export const Count = ({ value, to, label }: { value: string; to?: string; label?: string }) =>
  to ? (
    <Link to={to} aria-label={label && `${label}: ${value}`} className="hover:underline">
      {value}
    </Link>
  ) : (
    value
  );

/** The call report's original bands: below 50%, 50 through 79%, and 80% or higher. */
export const RateMeter = ({ share, label }: { share: number | null; label: string }) =>
  share === null ? null : (
    <progress
      aria-label={label}
      value={share}
      max={1}
      className={
        share >= 0.8
          ? 'block h-1.5 w-full accent-success'
          : share >= 0.5
            ? 'block h-1.5 w-full accent-warning'
            : 'block h-1.5 w-full accent-destructive'
      }
    />
  );

/** A headline number with what it counts, and an optional note under it. */
export const Stat = ({
  label,
  value,
  hint,
  tone,
  share,
  to,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'text-success-text' | 'text-warning-text' | 'text-destructive-text' | 'text-primary-text';
  share?: number | null;
  to?: string;
}) => (
  <div className="flex min-w-32 flex-1 flex-col gap-1">
    <span className="text-xs font-medium text-muted-foreground">{label}</span>
    <span className="text-xl font-semibold tabular-nums">
      <span className={tone}>
        <Count value={value} to={to} label={label} />
      </span>
    </span>
    {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    {share !== undefined && <RateMeter share={share} label={label} />}
  </div>
);

/** A row of `Stat`s that wraps as the tile narrows. */
export const Stats = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap gap-4">{children}</div>
);

/** What a tile says when the period has nothing to count. */
export const Nothing = ({ children }: { children: ReactNode }) => (
  <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>
);

export type BarRow = {
  key: string;
  label: ReactNode;
  name: string;
  value: number;
  color?: string | null;
  /** The list of what the row counts. */
  to?: string;
};

/**
 * Rows of "label, count, bar", the bar's length against the largest. A row's `color`, such as a
 * tag's, marks it with a dot. Hover or focus names the row in full.
 */
export const BarList = ({ rows, empty }: { rows: BarRow[]; empty: string }) => {
  const format = useFormat();
  const max = Math.max(...rows.map((row) => row.value), 1);

  if (rows.length === 0) return <Nothing>{empty}</Nothing>;

  return (
    <ul className="flex flex-col gap-2 text-sm">
      {rows.map((row) => {
        const cssVariables = {
          '--bar-width': `${Math.max((row.value / max) * 100, row.value ? 2 : 0)}%`,
          '--dot-color': row.color ?? 'var(--muted-foreground)',
        };

        return (
          <li key={row.key} style={cssVariables} className="flex items-center gap-3">
            <span className="flex w-2/5 min-w-0 items-center gap-2">
              {row.color && <span className="size-2 shrink-0 rounded-full bg-(--dot-color)" />}
              <span className="truncate">{row.label}</span>
            </span>
            <Tooltip>
              <Tooltip.Trigger
                delay={100}
                render={row.to ? <Link to={row.to} /> : undefined}
                aria-label={`${row.name}: ${format.number(row.value)}`}
                className="flex h-5 min-w-0 flex-1"
              >
                <span className="flex flex-1 items-center gap-2">
                  <span className="w-10 shrink-0 text-left tabular-nums">
                    {format.number(row.value)}
                  </span>
                  <span className="h-2.5 flex-1">
                    <span className="block h-full w-(--bar-width) rounded-r bg-primary" />
                  </span>
                </span>
              </Tooltip.Trigger>
              <Tooltip.Content>{row.name}</Tooltip.Content>
            </Tooltip>
          </li>
        );
      })}
    </ul>
  );
};

/** A share as a percent with one decimal, "–" without one. */
export const percentText = (share: number | null) =>
  share === null ? '–' : `${Math.round(share * 1000) / 10}%`;

/** `part` as a percent of `whole`, "–" of none. */
export const shareOf = (part: number, whole: number) => percentText(whole ? part / whole : null);

/** A small table of a tile's rows: who or what each row is, then its numbers on the right. */
export const MiniTable = ({
  heads: [lead, ...numbers],
  rows,
  empty,
  wideLead,
}: {
  heads: [string, ...string[]];
  rows: { key: string; lead: ReactNode; numbers: ReactNode[] }[];
  empty: string;
  /** Gives the first column a quarter of the table, for names that run long. */
  wideLead?: boolean;
}) => {
  if (rows.length === 0) return <Nothing>{empty}</Nothing>;

  return (
    <Table>
      <Table.Header>
        <Table.Row>
          <Table.Head className={cn(wideLead && 'w-1/4')}>{lead}</Table.Head>
          {numbers.map((head) => (
            <Table.Head key={head} className="text-right">
              {head}
            </Table.Head>
          ))}
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {rows.map((row) => (
          <Table.Row key={row.key}>
            <Table.Cell>
              <span className="block truncate px-3">{row.lead}</span>
            </Table.Cell>
            {row.numbers.map((value, index) => (
              <Table.Cell key={numbers[index]} className="text-right">
                <span className="block px-3 tabular-nums">{value}</span>
              </Table.Cell>
            ))}
          </Table.Row>
        ))}
      </Table.Body>
    </Table>
  );
};

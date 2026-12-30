import type { InferClientOutputs } from '@orpc/client';
import type { Client } from '@frontline/api';
import { IconChartBar } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { PanelSection, Skeleton, ToggleGroup, Tooltip, useFormat } from 'erxes-ui';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStatusNames } from '@/inbox/InboxFilter.tsx';
import type { Conversation } from '@/inbox/queries.ts';
import { TagDot } from '@/inbox/TagDot.tsx';
import { orpc } from '~/orpc.ts';
import { KindIcon, useKindNames } from '~/shared/kinds.tsx';
import { RetryButton } from '~/shared/List.tsx';
import { MemberLine } from '~/shared/Person.tsx';
import { DayChart } from './Charts.tsx';
import { minuteEnd, useReportRange } from './period.ts';
import { type PeriodLook, PeriodPick } from './PeriodPick.tsx';
import { Nothing, shareOf } from './Tile.tsx';

type Progress = InferClientOutputs<Client>['conversations']['progress'];

type StatusCounts = Record<Conversation['status'], number>;

const STATUS_COLORS = {
  new: 'var(--muted-foreground)',
  open: 'var(--warning)',
  resolved: 'var(--success)',
} satisfies Record<Conversation['status'], string>;

const STATUSES = ['new', 'open', 'resolved'] as const;

/** The customer's progress over the picked period, all time while `look` is null. */
const useProgress = (customerId: string, look: PeriodLook | null) => {
  const { timeZone, from, to } = useReportRange(look?.period ?? '30', look ?? undefined);
  // A period up to now stays open, so its query keeps one key as the minutes pass.
  const period = look && { from, to: to.getTime() === minuteEnd() ? undefined : to };

  return useQuery(
    orpc.conversations.progress.queryOptions({ input: { customerId, timeZone, ...period } }),
  );
};

/** How many conversations each status has, beside its colour in the chart and the bars. */
const Totals = ({ days }: Pick<Progress, 'days'>) => {
  const format = useFormat();
  const names = useStatusNames();

  return (
    <dl className="flex justify-between gap-2 px-2 text-xs">
      {STATUSES.map((status) => (
        <div key={status} className="flex items-center gap-1.5">
          <TagDot color={STATUS_COLORS[status]} />
          <dt className="text-muted-foreground">{names[status]}</dt>
          <dd className="font-medium tabular-nums">
            {format.number(days.reduce((sum, day) => sum + day[status], 0))}
          </dd>
        </div>
      ))}
    </dl>
  );
};

/**
 * One assignee, source or tag: the share of its conversations that are resolved over a bar split
 * by status. Hover or focus says how many each status has.
 */
const SplitRow = ({ lead, counts }: { lead: ReactNode; counts: StatusCounts }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const names = useStatusNames();
  const total = counts.new + counts.open + counts.resolved;

  return (
    <li className="flex flex-col gap-1 px-2 py-1 text-xs">
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex min-w-0 flex-1 items-center gap-2">{lead}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {t('resolved-of-total', '{{share}} of {{total}} resolved', {
            share: shareOf(counts.resolved, total),
            total: format.number(total),
          })}
        </span>
      </span>
      <Tooltip>
        <Tooltip.Trigger
          delay={100}
          aria-label={STATUSES.map(
            (status) => `${names[status]}: ${format.number(counts[status])}`,
          ).join(', ')}
          className="flex w-full"
        >
          <span className="flex h-2 flex-1 gap-0.5 overflow-hidden rounded-full">
            {STATUSES.filter((status) => counts[status] > 0).map((status) => {
              const cssVariables = {
                '--share': String(counts[status]),
                '--status-color': STATUS_COLORS[status],
              };

              return (
                <span
                  key={status}
                  style={cssVariables}
                  className="min-w-1 grow-(--share) basis-0 bg-(--status-color)"
                />
              );
            })}
          </span>
        </Tooltip.Trigger>
        <Tooltip.Content>
          <span className="flex flex-col gap-1">
            {STATUSES.map((status) => (
              <span key={status} className="flex items-center gap-1.5">
                <TagDot color={STATUS_COLORS[status]} />
                {names[status]}
                <span className="ml-auto pl-3 tabular-nums">{format.number(counts[status])}</span>
              </span>
            ))}
          </span>
        </Tooltip.Content>
      </Tooltip>
    </li>
  );
};

const BREAKDOWNS = ['assignee', 'source', 'tag'] as const;

type BreakdownName = (typeof BREAKDOWNS)[number];

/** The same conversations by assignee, source or tag, one at a time. */
const Breakdown = ({
  progress,
  by,
  setBy,
}: {
  progress: Progress;
  by: BreakdownName;
  setBy: (by: BreakdownName) => void;
}) => {
  const { t } = useTranslation('frontline');
  const kinds = useKindNames();

  const names = {
    assignee: t('assignee', 'Assignee'),
    source: t('source', 'Source'),
    tag: t('tag', 'Tag'),
  };

  return (
    <>
      <ToggleGroup
        value={[by]}
        onValueChange={([value]) => {
          const picked = BREAKDOWNS.find((name) => name === value);

          if (picked) setBy(picked);
        }}
        size="sm"
        variant="outline"
        aria-label={t('progress-by', 'Progress by')}
      >
        {BREAKDOWNS.map((name) => (
          <ToggleGroup.Item key={name} value={name} className="flex-1">
            {names[name]}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup>
      {by === 'tag' && progress.tags.length === 0 ? (
        <Nothing>{t('no-tagged-conversations', 'No tagged conversations in this period.')}</Nothing>
      ) : (
        <ul aria-label={names[by]} className="flex flex-col gap-1">
          {by === 'assignee' &&
            progress.assignees.map((row) => (
              <SplitRow
                key={row.assigneeId}
                counts={row}
                lead={
                  <MemberLine id={row.assigneeId} placeholder={t('unassigned', 'Unassigned')} />
                }
              />
            ))}
          {by === 'source' &&
            progress.sources.map((row) => (
              <SplitRow
                key={row.kind}
                counts={row}
                lead={
                  <>
                    <KindIcon kind={row.kind} className="size-3.5 shrink-0" />
                    <span className="truncate">{kinds[row.kind] ?? row.kind}</span>
                  </>
                }
              />
            ))}
          {by === 'tag' &&
            progress.tags.map((row) => (
              <SplitRow
                key={row.tagId}
                counts={row}
                lead={
                  <>
                    <TagDot color={row.colorCode} />
                    <span className="truncate">{row.name}</span>
                  </>
                }
              />
            ))}
        </ul>
      )}
    </>
  );
};

/**
 * How the member's conversations with the customer stand: each status's count, the days they
 * started, and who, where and what they were about. Nothing for a customer with none at all. It
 * sits with the reports for their stylesheet, as core's customer pages load no other of ours.
 */
export const ConversationProgress = ({ customerId }: { customerId: string }) => {
  const { t } = useTranslation('frontline');
  const statuses = useStatusNames();
  const [look, setLook] = useState<PeriodLook | null>(null);
  // Kept here, as the breakdown leaves the screen while a period loads or has nothing.
  const [by, setBy] = useState<BreakdownName>('assignee');
  const { data: progress, error, refetch } = useProgress(customerId, look);
  const none = progress?.days.length === 0;

  if (none && !look) return null;

  return (
    <PanelSection title={t('progress', 'Progress')} icon={IconChartBar}>
      <PeriodPick
        look={look}
        change={(patch) =>
          setLook((current) => ({ period: '30', from: null, to: null, ...current, ...patch }))
        }
        onAllTime={() => setLook(null)}
      />
      {error ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-xs text-destructive-text">{error.message}</p>
          <RetryButton error={error} retry={() => refetch({ cancelRefetch: false })} />
        </div>
      ) : !progress ? (
        <Skeleton className="h-64" />
      ) : none ? (
        <Nothing>{t('no-conversations-in-period', 'No conversations in this period.')}</Nothing>
      ) : (
        <div className="flex flex-col gap-3 pt-1">
          <Totals days={progress.days} />
          <DayChart
            days={progress.days}
            config={{
              new: { label: statuses.new, color: STATUS_COLORS.new },
              open: { label: statuses.open, color: STATUS_COLORS.open },
              resolved: { label: statuses.resolved, color: STATUS_COLORS.resolved },
            }}
            empty={t('no-conversations-in-period', 'No conversations in this period.')}
            visual="bar"
          />
          <Breakdown progress={progress} by={by} setBy={setBy} />
        </div>
      )}
    </PanelSection>
  );
};

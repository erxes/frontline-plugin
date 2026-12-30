import { useQueryStates } from 'nuqs';
import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { CONVERSATION_TYPE } from '~/plugin.ts';
import { useKindNames } from '~/shared/kinds.tsx';
import {
  type AgentRow,
  listOf,
  type Outcome,
  PICKED,
  type Range,
  type Report,
  useOutcomeNames,
} from './agentOutcomes.tsx';
import { RecordPages } from './CardRecords.tsx';
import { useReportDate } from './period.ts';
import { PAGE } from './records.ts';

type Picked = { outcome: Outcome | null; agentId: string | null };

/** The list's columns, and a page of the conversations picked. */
const useSessionSource = ({ from, to, timeZone }: Range, { outcome, agentId }: Picked) => {
  const { t } = useTranslation('frontline');
  const names = useOutcomeNames();
  const kinds = useKindNames();
  const date = useReportDate();
  const deleted = t('deleted-agent', 'Deleted agent');

  return {
    queryKey: ['agent-sessions', from, to, timeZone, outcome, agentId],
    contentType: CONVERSATION_TYPE,
    heads: [
      t('customer', 'Customer'),
      t('last-message', 'Last message'),
      t('ai-agent', 'AI agent'),
      t('agent-report-outcome', 'Outcome'),
      t('channel', 'Channel'),
      t('source', 'Source'),
      t('started-at', 'Started at'),
    ],
    fetch: async (cursor: string | undefined) => {
      const page = await orpc.reports.agentSessions.call({
        from,
        to,
        timeZone,
        cursor,
        limit: PAGE,
        outcome: outcome ?? undefined,
        agentId: agentId ?? undefined,
      });

      return {
        nextCursor: page.nextCursor,
        lines: page.sessions.map((row) => ({
          id: row.id,
          contentId: row.conversationId,
          cells: [
            { customer: row.customerId },
            row.content,
            row.agentName ?? deleted,
            names[row.outcome],
            row.channelName,
            kinds[row.kind] ?? row.kind,
            date(row.createdAt),
          ],
        })),
      };
    },
  };
};

/** The conversations behind the number picked, or behind them all. */
export const AgentSessions = ({
  report,
  range,
  periodKey,
  nameOf,
  ref,
}: {
  report: Report;
  range: Range;
  /** The period picked; a new one starts the list over. */
  periodKey: string;
  nameOf: (agent: AgentRow) => string;
  ref: Ref<HTMLElement>;
}) => {
  const { t } = useTranslation('frontline');
  const [{ outcome, agent: agentId }] = useQueryStates(PICKED);
  const names = useOutcomeNames();
  const source = useSessionSource(range, { outcome, agentId });
  const agent = report.agents.find((row) => row.agentId === agentId);
  const counted = agentId ? agent : report;
  const title = outcome ? names[outcome] : t('agent-report-all', 'All conversations agents took');

  return (
    <section
      ref={ref}
      aria-label={t('conversations', 'Conversations')}
      className="flex scroll-mt-4 flex-col gap-3 rounded-xl border bg-background p-3 shadow-xs"
    >
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h2 className="min-w-0 text-sm font-medium wrap-anywhere">
          {agent ? `${nameOf(agent)} · ${title}` : title}
        </h2>
        {(outcome || agentId) && (
          <Link to={listOf({})} className="shrink-0 text-sm text-primary-text hover:underline">
            {t('show-all', 'Show all')}
          </Link>
        )}
      </div>
      <RecordPages
        key={JSON.stringify([periodKey, outcome, agentId])}
        {...source}
        total={counted?.[outcome ?? 'taken'] ?? 0}
        empty={t('no-conversations-in-period', 'No conversations in this period.')}
      />
    </section>
  );
};

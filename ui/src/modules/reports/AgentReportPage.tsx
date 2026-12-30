import { useQuery } from '@tanstack/react-query';
import { cn, Skeleton, useFormat } from 'erxes-ui';
import { useAtom } from 'jotai';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { NoAgents } from '@/agents/NoAgents.tsx';
import { useAgents } from '@/agents/queries.ts';
import { orpc } from '~/orpc.ts';
import { useCan } from '~/shared/permissions.ts';
import {
  type AgentRow,
  ListLink,
  listOf,
  type Outcome,
  OUTCOMES,
  type Range,
  type Report,
  useOutcomeNames,
} from './agentOutcomes.tsx';
import { AgentSessions } from './AgentSessions.tsx';
import { pagePeriod } from './look.ts';
import { useReportDate, useReportRange } from './period.ts';
import { live } from './queries.ts';
import { ReportFrame, SummaryCard } from './ReportFrame.tsx';
import { MiniTable, Nothing, shareOf, Tile } from './Tile.tsx';

/** The one that leads wears the brand colour; the others step back. */
const OUTCOME_FILLS = {
  finished: 'bg-primary',
  person: 'bg-muted-foreground',
  ongoing: 'bg-muted-foreground/40',
} satisfies Record<Outcome, string>;

/** How the conversations ended, as parts of one bar over the key that names and counts them. */
const OutcomeBar = ({ report, show }: { report: Report; show: () => void }) => {
  const names = useOutcomeNames();

  return (
    <div className="flex flex-col gap-3">
      <div aria-hidden className="flex h-2.5 gap-0.5 overflow-hidden rounded-sm">
        {OUTCOMES.filter((outcome) => report[outcome]).map((outcome) => {
          const cssVariables = { '--part': String(report[outcome]) };

          return (
            <span
              key={outcome}
              style={cssVariables}
              className={cn('min-w-1 basis-0 grow-(--part)', OUTCOME_FILLS[outcome])}
            />
          );
        })}
      </div>
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {OUTCOMES.map((outcome) => (
          <li key={outcome} className="flex items-center gap-2">
            <span className={cn('size-2 shrink-0 rounded-full', OUTCOME_FILLS[outcome])} />
            <span className="text-muted-foreground">{names[outcome]}</span>
            <span className="font-medium tabular-nums">
              <ListLink
                value={report[outcome]}
                label={names[outcome]}
                to={listOf({ outcome })}
                show={show}
              />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** What the page says of a period with no answers: that there is no agent yet, or only that. */
const NoneTaken = () => {
  const { t } = useTranslation('frontline');
  const manage = useCan()('integrationManage');
  const agents = useAgents();

  if (agents.isPending) return <Skeleton className="h-44" />;

  if (agents.data?.length === 0) return <NoAgents manage={manage} />;

  return (
    <Nothing>
      {t('agent-report-none', 'No AI agent answered a conversation in this period.')}
    </Nothing>
  );
};

/** The number that leads: what the agents finished alone, out of all they took. */
const Lead = ({ report, range, show }: { report: Report; range: Range; show: () => void }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const date = useReportDate();
  const names = useOutcomeNames();
  const { taken, finished, countedSince } = report;

  return (
    <div className="flex flex-col gap-5 p-1">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-medium">{names.finished}</h2>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-2xl font-semibold tabular-nums">
            <ListLink
              value={finished}
              label={names.finished}
              to={listOf({ outcome: 'finished' })}
              show={show}
            />
          </span>
          <Link to={listOf({})} onClick={show} className="text-muted-foreground hover:underline">
            {t('agent-report-of', {
              defaultValue_one: 'of {{formatted}} conversation',
              defaultValue_other: 'of {{formatted}} conversations',
              count: taken,
              formatted: format.number(taken),
            })}
          </Link>
          <span className="text-muted-foreground tabular-nums">{shareOf(finished, taken)}</span>
        </p>
        <p className="max-w-prose text-xs text-muted-foreground">
          {t(
            'agent-report-definition',
            'The agent answered, no person stepped in, and it was resolved or quiet for 24 hours.',
          )}
          {countedSince && range.from < countedSince && (
            <> {t('agent-report-since', 'Counted from {{date}}.', { date: date(countedSince) })}</>
          )}
        </p>
      </div>
      <OutcomeBar report={report} show={show} />
    </div>
  );
};

/** Each agent's part of the numbers. */
const AgentTable = ({
  agents,
  nameOf,
  show,
}: {
  agents: AgentRow[];
  nameOf: (agent: AgentRow) => string;
  show: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const names = useOutcomeNames();
  const taken = t('agent-report-taken', 'Took');

  return (
    <section
      aria-label={t('agent-report-by-agent', 'By agent')}
      className="rounded-xl border bg-background p-3 shadow-xs"
    >
      <div className="overflow-x-auto contain-inline-size">
        <div className="max-md:min-w-2xl">
          <MiniTable
            wideLead
            heads={[
              t('ai-agent', 'AI agent'),
              taken,
              names.finished,
              t('agent-report-share', 'Share'),
              names.person,
              names.ongoing,
            ]}
            rows={agents.map((agent) => {
              const name = nameOf(agent);

              const linked = (key: 'taken' | Outcome) => (
                <ListLink
                  value={agent[key]}
                  label={`${name}, ${key === 'taken' ? taken : names[key]}`}
                  to={listOf({ agent: agent.agentId, outcome: key === 'taken' ? undefined : key })}
                  show={show}
                />
              );

              return {
                key: agent.agentId,
                lead: <span title={name}>{name}</span>,
                numbers: [
                  linked('taken'),
                  linked('finished'),
                  shareOf(agent.finished, agent.taken),
                  linked('person'),
                  linked('ongoing'),
                ],
              };
            })}
            empty=""
          />
        </div>
      </div>
    </section>
  );
};

/**
 * What the customer agents achieved in the period: how many conversations they finished with no
 * person involved out of those they took, each agent's part, and the conversations themselves.
 */
export const AgentReportPage = () => {
  const { t } = useTranslation('frontline');
  const [period, setPeriod] = useAtom(pagePeriod('agents'));
  const range = useReportRange(period.period, period);
  const query = useQuery(orpc.reports.agents.queryOptions(live(range)));
  const list = useRef<HTMLElement>(null);
  const report = query.data;
  const deleted = t('deleted-agent', 'Deleted agent');
  const nameOf = (agent: AgentRow) => agent.name ?? deleted;
  const show = () => list.current?.scrollIntoView();

  return (
    <ReportFrame name={t('ai-agents', 'AI agents')}>
      <SummaryCard timeZone={range.timeZone} period={period} setPeriod={setPeriod}>
        <Tile query={query} tall>
          {(shown) =>
            shown.taken ? <Lead report={shown} range={range} show={show} /> : <NoneTaken />
          }
        </Tile>
      </SummaryCard>
      {report && report.agents.length > 1 && (
        <AgentTable agents={report.agents} nameOf={nameOf} show={show} />
      )}
      {report && report.taken > 0 && (
        <AgentSessions
          ref={list}
          report={report}
          range={range}
          periodKey={JSON.stringify(period)}
          nameOf={nameOf}
        />
      )}
    </ReportFrame>
  );
};

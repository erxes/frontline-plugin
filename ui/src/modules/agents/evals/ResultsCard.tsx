import { IconUserShare } from '@tabler/icons-react';
import { Badge, Select, Skeleton, Spinner, Table, useFormat } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { BotText } from '@/inbox/MessageContent.tsx';
import { ListError } from '~/shared/List.tsx';
import { CheckResults } from './CheckChips.tsx';
import {
  type EvalResult,
  type EvalRun,
  passRate,
  underWay,
  useEvalRun,
  useEvalRuns,
} from './queries.ts';

const StatusBadge = ({ run }: { run: EvalRun }) => {
  const { t } = useTranslation('frontline');

  if (underWay(run))
    return (
      <Badge variant="info">
        <Spinner size="sm" />
        {run.status === 'queued' ? t('eval-queued', 'Queued') : t('eval-running', 'Running')}
      </Badge>
    );

  return run.status === 'failed' ? (
    <Badge variant="destructive">{t('eval-failed', 'Failed')}</Badge>
  ) : (
    <Badge variant="success">{t('eval-completed', 'Completed')}</Badge>
  );
};

/** How many cases passed of those asked, as a bar and in numbers. */
const Summary = ({ run }: { run: EvalRun }) => {
  const { t } = useTranslation('frontline');
  const rate = passRate(run);
  const ran = run.passedCases + run.failedCases;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge run={run} />
        <span className="font-medium">
          {t('eval-passed-of', '{{passed}}/{{total}} passed', {
            passed: run.passedCases,
            total: run.totalCases,
          })}
        </span>
        {rate !== null && <span className="text-muted-foreground">{rate}%</span>}
        {underWay(run) && (
          <span className="text-muted-foreground">
            {t('eval-asked-of', '{{ran}} of {{total}} asked', { ran, total: run.totalCases })}
          </span>
        )}
      </div>
      <progress
        className="h-2 w-full overflow-hidden rounded-full [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
        value={run.passedCases}
        max={Math.max(run.totalCases, 1)}
        aria-label={t('eval-pass-rate', 'Pass rate')}
      />
      {run.error && (
        <p role="alert" className="text-sm text-destructive-text">
          {run.error}
        </p>
      )}
    </div>
  );
};

/** Wraps a cell's text in its column: `Table.Cell` keeps it on one line by default. */
const TEXT_CELL = 'overflow-hidden align-top wrap-break-word whitespace-pre-wrap';

const ResultRow = ({ result }: { result: EvalResult }) => {
  const { t } = useTranslation('frontline');
  const { number } = useFormat();

  return (
    <Table.Row>
      <Table.Cell inset="sm" className={TEXT_CELL}>
        <span className="block font-medium">{result.caseTitle}</span>
        {result.customerMessage}
      </Table.Cell>
      <Table.Cell inset="sm" tone="muted" className={TEXT_CELL}>
        {result.referenceAnswer ?? '—'}
      </Table.Cell>
      <Table.Cell inset="sm" className={TEXT_CELL}>
        {result.agentAnswer ? <BotText content={result.agentAnswer} /> : '—'}
        {result.handedOff && (
          <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <IconUserShare className="size-3.5 shrink-0" aria-hidden />
            {t('agent-handed-off', 'Handed to a person: {{reason}}', {
              reason: result.handedOff,
            })}
          </span>
        )}
        <span className="mt-1 block text-xs text-muted-foreground">
          {t('eval-seconds', '{{seconds}} s', {
            seconds: number(result.latencyMs / 1000, { maxDecimals: 1 }),
          })}
        </span>
      </Table.Cell>
      <Table.Cell inset="sm" className="align-top whitespace-normal">
        <CheckResults results={result.checkResults} />
      </Table.Cell>
    </Table.Row>
  );
};

/** One run's results side by side: the question, the member's answer, the agent's, the checks. */
const RunResults = ({ runId }: { runId: string }) => {
  const { t } = useTranslation('frontline');
  const run = useEvalRun(runId);

  if (run.error) return <ListError error={run.error} retry={() => void run.refetch()} />;

  if (!run.data) return <Skeleton className="h-40" />;

  return (
    <>
      <Summary run={run.data} />
      {run.data.results.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <Table className="min-w-3xl table-fixed">
            <Table.Header>
              <Table.Row>
                <Table.Head>{t('eval-customer-message', 'Customer message')}</Table.Head>
                <Table.Head>{t('eval-member-reference', "Member's answer")}</Table.Head>
                <Table.Head>{t('eval-agent-answer', "Agent's answer")}</Table.Head>
                <Table.Head className="w-56">{t('eval-checks', 'Checks')}</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {run.data.results.map((result) => (
                <ResultRow key={result.id} result={result} />
              ))}
            </Table.Body>
          </Table>
        </div>
      )}
    </>
  );
};

/** The agent's runs: the one picked, the latest at first, with its results. */
export const ResultsCard = ({
  agentId,
  runId,
  onPick,
}: {
  agentId: string;
  runId?: string;
  onPick: (runId: string) => void;
}) => {
  const { t } = useTranslation('frontline');
  const { dateTime } = useFormat();
  const runs = useEvalRuns(agentId);
  const shown = runId ?? runs.data?.[0]?.id;

  if (runs.error) return <ListError error={runs.error} retry={() => void runs.refetch()} />;

  if (!runs.data) return <Skeleton className="h-24" />;

  if (!shown) return null;

  const current = runs.data.find((run) => run.id === shown);

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-background p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t('eval-results', 'Results')}</h2>
        <Select
          value={shown}
          onValueChange={(next) => {
            if (typeof next === 'string') onPick(next);
          }}
        >
          <Select.Trigger className="w-60" aria-label={t('eval-pick-run', 'Run')}>
            <Select.Value>{current && dateTime(current.createdAt)}</Select.Value>
          </Select.Trigger>
          <Select.Content>
            {runs.data.map((run) => (
              <Select.Item key={run.id} value={run.id}>
                {dateTime(run.createdAt)} · {run.passedCases}/{run.totalCases}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </div>
      <RunResults runId={shown} />
    </section>
  );
};

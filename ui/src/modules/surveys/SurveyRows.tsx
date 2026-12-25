import {
  IconCalendarUp,
  IconChartBar,
  IconCircles,
  IconDots,
  IconHelp,
  IconLetterCase,
  IconProgressCheck,
  IconSend,
  IconUser,
  IconUsers,
} from '@tabler/icons-react';
import {
  Button,
  buttonVariants,
  RecordList,
  type RecordListGroup,
  RecordTable,
  type RecordTableColumnDef,
  RecordTableInlineCell,
  Tooltip,
  useFormat,
} from 'erxes-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ChannelLabel } from '~/shared/ChannelSelect.tsx';
import { RowDate } from '~/shared/List.tsx';
import { ActionsMenu, RowActions, TextCell } from '~/shared/Records.tsx';
import type { Paging } from '~/shared/paging.ts';
import { column as columnOf, DateCell, PagedRows } from '~/shared/Table.tsx';
import { StatusBadge, SurveyTitle, useSurveyActions } from './SurveyCells.tsx';
import {
  SURVEY_STATUSES,
  type ListedSurvey,
  type Survey,
  surveyPath,
  useStatusNames,
} from './useSurveys.ts';
import { MemberLine } from '~/shared/Person.tsx';

const RowMenu = ({ survey }: { survey: Survey }) => {
  const { t } = useTranslation('frontline');

  return (
    <ActionsMenu
      trigger={
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('survey-actions', 'Actions for {{title}}', { title: survey.title })}
        >
          <IconDots />
        </Button>
      }
      actions={useSurveyActions(survey)}
    />
  );
};

/** Preview the first question on hover or focus. The link opens all questions' results. */
const ResultsLink = ({ survey }: { survey: ListedSurvey }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const first = survey.steps[0];

  const link = (
    <Link
      to={surveyPath(survey.id, 'results')}
      aria-label={t('survey-results-for', 'Results for {{title}}', { title: survey.title })}
      className={buttonVariants({ variant: 'outline', size: 'sm' })}
    >
      <IconChartBar />
      <span className="hidden @xs:inline">{t('survey-results', 'Results')}</span>
    </Link>
  );

  return (
    <Tooltip.Provider>
      <Tooltip>
        <Tooltip.Trigger render={link} />
        <Tooltip.Content className="max-w-64 break-words">
          <span className="block font-medium">{first?.question ?? survey.title}</span>
          {survey.voterCount
            ? first?.options.map((option) => (
                <span key={option.id} className="flex justify-between gap-3">
                  <span className="min-w-0">{option.text}</span>
                  <span className="tabular-nums">
                    {format.number(survey.options[option.id] ?? 0)}
                  </span>
                </span>
              ))
            : t('survey-no-votes', 'No votes yet')}
        </Tooltip.Content>
      </Tooltip>
    </Tooltip.Provider>
  );
};

const SurveyRow = ({ survey }: { survey: ListedSurvey }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const question = survey.steps[0]?.question;

  return (
    <div className="@container flex min-w-0 flex-1 items-center gap-2 py-1.5 text-xs @md:gap-4">
      <div className="flex min-w-0 flex-1 flex-col items-start">
        <SurveyTitle survey={survey} className="h-auto max-w-full px-2 py-0.5 text-sm" />
        {question && (
          <span className="max-w-full truncate px-2 text-muted-foreground">{question}</span>
        )}
      </div>
      <span className="hidden w-1/5 max-w-52 shrink-0 text-muted-foreground @xl:flex">
        <ChannelLabel id={survey.channelId} />
      </span>
      <span className="hidden w-36 shrink-0 @5xl:block">
        <MemberLine id={survey.createdBy} />
      </span>
      <span className="hidden @3xl:block">
        <RowDate date={survey.updatedAt} />
      </span>
      <dl className="hidden shrink-0 gap-4 text-center tabular-nums @2xs:flex">
        <div className="hidden min-w-14 flex-col-reverse @md:flex">
          <dt className="text-muted-foreground">{t('survey-sent', 'Sent')}</dt>
          <dd className="text-sm font-medium">{format.number(survey.sentCount)}</dd>
        </div>
        <div className="flex min-w-14 flex-col-reverse">
          <dt className="text-muted-foreground">{t('survey-voters', 'Voters')}</dt>
          <dd className="text-sm font-medium">{format.number(survey.voterCount)}</dd>
        </div>
      </dl>
      <span className="flex shrink-0 items-center gap-2">
        <ResultsLink survey={survey} />
        <RowMenu survey={survey} />
      </span>
    </div>
  );
};

/**
 * The surveys grouped by status, what waits for review first, each group under a header that
 * folds it away. Inside `RecordList.Provider`, whose selection the bulk bar reads.
 */
export const SurveyList = ({ surveys }: { surveys: ListedSurvey[] }) => {
  const statuses = useStatusNames();
  const byStatus = Map.groupBy(surveys, (survey) => survey.status);

  const groups: RecordListGroup<ListedSurvey>[] = SURVEY_STATUSES.flatMap((status) => {
    const rows = byStatus.get(status) ?? [];

    return rows.length === 0 ? [] : [{ id: status, label: statuses[status], rows }];
  });

  return (
    <RecordList
      className="[&_[data-record-row]]:h-auto [&_[data-record-row]]:min-h-12"
      selectable={surveys.some((survey) => survey.canManage)}
      groups={groups}
      rowId={(survey) => survey.id}
      rowLabel={(survey) => survey.title}
      renderRow={(survey) => <SurveyRow survey={survey} />}
    />
  );
};

const column = columnOf<Survey>;

const MoreCell = ({ survey }: { survey: Survey }) => {
  const { t } = useTranslation('frontline');

  return (
    <RowActions
      label={t('survey-actions', 'Actions for {{title}}', { title: survey.title })}
      actions={useSurveyActions(survey)}
    />
  );
};

const useColumns = (manage: boolean): RecordTableColumnDef<Survey>[] => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  return [
    {
      id: 'more',
      header: () => <RecordTable.ColumnSelector />,
      cell: ({ row }) => <MoreCell survey={row.original} />,
      size: 33,
    },
    ...(manage ? [RecordTable.checkboxColumnOf<Survey>()] : []),
    column('title', t('title', 'Title'), IconLetterCase, 260, (survey) => (
      <RecordTableInlineCell>
        <SurveyTitle survey={survey} />
      </RecordTableInlineCell>
    )),
    column('status', t('status', 'Status'), IconProgressCheck, 160, (survey) => (
      <RecordTableInlineCell>
        <StatusBadge status={survey.status} />
      </RecordTableInlineCell>
    )),
    column('channel', t('channel', 'Channel'), IconCircles, 180, (survey) => (
      <RecordTableInlineCell>
        <ChannelLabel id={survey.channelId} />
      </RecordTableInlineCell>
    )),
    column('question', t('survey-question', 'Question'), IconHelp, 280, (survey) => (
      <TextCell value={survey.steps[0]?.question ?? null} />
    )),
    column('voteCount', t('survey-votes', 'Votes'), IconUsers, 100, (survey) => (
      <RecordTableInlineCell>{format.number(survey.voteCount)}</RecordTableInlineCell>
    )),
    column('sentCount', t('survey-sent', 'Sent'), IconSend, 100, (survey) => (
      <RecordTableInlineCell>{format.number(survey.sentCount)}</RecordTableInlineCell>
    )),
    column('createdBy', t('created-by', 'Created by'), IconUser, 200, (survey) => (
      <RecordTableInlineCell>
        <MemberLine id={survey.createdBy} />
      </RecordTableInlineCell>
    )),
    column('updatedAt', t('updated-at', 'Updated at'), IconCalendarUp, 140, (survey) => (
      <DateCell date={survey.updatedAt} />
    )),
  ];
};

/** The surveys as a table, a page at a time. */
export const SurveysTable = ({
  surveys,
  manage,
  paging,
  children,
}: {
  surveys: Survey[];
  /** Whether rows can be picked for the bulk bar (`children`). */
  manage: boolean;
  paging: Paging;
  children: ReactNode;
}) => (
  <RecordTable.Provider
    tableId="frontline_surveys"
    columns={useColumns(manage)}
    data={surveys}
    stickyColumns={['more', 'checkbox', 'title']}
    className="m-3"
  >
    <PagedRows paging={paging} count={surveys.length} />
    {children}
  </RecordTable.Provider>
);

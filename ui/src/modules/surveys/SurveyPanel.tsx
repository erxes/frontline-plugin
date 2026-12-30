import { IconDots } from '@tabler/icons-react';
import {
  Button,
  PanelSection,
  Skeleton,
  type TRecordSlotProps,
  RecordFacts,
  RecordNextStep,
  useFormat,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { PageLink, PanelSkeleton, PanelError, RecordMeta } from '~/shared/Panel.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import { StatusBadge, useSurveyActions } from './SurveyCells.tsx';
import {
  type Survey,
  surveyPath,
  useSurvey,
  useSetSurveyStatus,
  type SurveyStatus,
} from './useSurveys.ts';
import { ChannelLink } from '~/shared/ChannelSelect.tsx';

// A survey opens on its own page (`SurveyPage.tsx`). Core's side panel still draws one where core
// opens it by its type, such as an old `?panel=` address, so it shows the survey at a glance.

/** The survey's title; its own page changes it. */
export const SurveyTitleSlot = ({ contentId }: TRecordSlotProps) => {
  const survey = useSurvey(contentId);

  if (survey.isPending) return <Skeleton className="h-5 w-40" />;

  return survey.data?.title ?? survey.error?.message;
};

/** Under the title: where it stands, and its channel. */
export const SurveySubtitle = ({ contentId }: TRecordSlotProps) => {
  const { data: survey } = useSurvey(contentId);

  if (!survey) return null;

  return (
    <>
      <StatusBadge status={survey.status} />
      <ChannelLink id={survey.channelId} />
    </>
  );
};

/** How the survey does, and answering a request for one. */
export const SurveySummary = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const { data: survey } = useSurvey(contentId);
  const setStatus = useSetSurveyStatus();

  if (!survey) return null;

  const move = (status: SurveyStatus) => setStatus.mutate({ ids: [survey.id], status });

  return (
    <>
      <RecordFacts
        facts={[
          { label: t('survey-votes', 'Votes'), value: format.number(survey.voteCount) },
          { label: t('survey-sent', 'Sent'), value: format.number(survey.sentCount) },
        ]}
      />
      {survey.status === 'pending' && survey.canManage && (
        <RecordNextStep text={t('survey-pending-note', 'Approve it to start taking votes')}>
          <Button size="lg" disabled={setStatus.isPending} onClick={() => move('active')}>
            {t('survey-approve', 'Approve')}
          </Button>
          <Button
            size="lg"
            variant="outline"
            disabled={setStatus.isPending}
            onClick={() => move('rejected')}
          >
            {t('survey-reject', 'Reject')}
          </Button>
        </RecordNextStep>
      )}
    </>
  );
};

const SurveyMenu = ({ survey }: { survey: Survey }) => {
  const { t } = useTranslation('frontline');

  return (
    <ActionsMenu
      trigger={
        <Button variant="ghost" size="icon" aria-label={t('survey-menu', 'Survey actions')}>
          <IconDots />
        </Button>
      }
      actions={useSurveyActions(survey)}
    />
  );
};

/** The header's menu: the survey's sections, and for its channel's admins its moves and delete. */
export const SurveyActions = ({ contentId }: TRecordSlotProps) => {
  const survey = useSurvey(contentId).data;

  return survey ? <SurveyMenu survey={survey} /> : null;
};

/** The survey's page sections, with how many questions and votes, then its history. */
const Overview = ({ survey }: { survey: Survey }) => {
  const { t } = useTranslation('frontline');

  return (
    <>
      <PanelSection title={t('survey-overview', 'Overview')}>
        <PageLink
          to={surveyPath(survey.id)}
          label={t('survey-questions', 'Questions')}
          count={survey.steps.length}
        />
        <PageLink to={surveyPath(survey.id, 'settings')} label={t('settings', 'Settings')} />
        <PageLink
          to={surveyPath(survey.id, 'results')}
          label={t('survey-results', 'Results')}
          count={survey.voteCount}
        />
      </PanelSection>
      <RecordMeta createdBy={survey.createdBy} createdAt={survey.createdAt} />
    </>
  );
};

/** The Detail tab: the survey at a glance; its own page sets it up. */
export const SurveyDetail = ({ contentId }: TRecordSlotProps) => {
  const survey = useSurvey(contentId);

  if (survey.isPending) return <PanelSkeleton />;

  if (survey.isError) return <PanelError>{survey.error.message}</PanelError>;

  return <Overview survey={survey.data} />;
};

import { IconDots, IconProgressCheck, IconSend, IconUsers } from '@tabler/icons-react';
import { Button, PanelField, PanelSection, Skeleton, type TRecordSlotProps } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { InfoRow, PageLink, PanelSkeleton } from '~/shared/Panel.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import { StatusBadge, useSurveyActions } from './SurveyCells.tsx';
import { type Survey, surveyPath, useSurvey } from './useSurveys.ts';

// A survey opens on its own page (`SurveyPage.tsx`). Core's side panel still draws one where core
// opens it by its type, such as an old `?panel=` address, so it shows the survey at a glance.

/** The panel header's title: the survey's title. */
export const SurveyTitleSlot = ({ contentId }: TRecordSlotProps) => {
  const survey = useSurvey(contentId);

  if (survey.isPending) return <Skeleton className="h-4 w-32" />;

  return <span className="truncate">{survey.data?.title ?? survey.error?.message}</span>;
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

/** The survey's page sections, with how many questions and votes, and where it stands. */
const Overview = ({ survey }: { survey: Survey }) => {
  const { t } = useTranslation('frontline');

  return (
    <PanelSection title={t('survey-overview', 'Overview')}>
      <PageLink
        to={surveyPath(survey.id)}
        label={t('survey-questions', 'Questions')}
        count={survey.steps.length}
      />
      <PageLink to={surveyPath(survey.id, 'settings')} label={t('settings', 'Settings')} count="" />
      <PageLink
        to={surveyPath(survey.id, 'results')}
        label={t('survey-results', 'Results')}
        count={survey.voteCount}
      />
      <PanelField icon={IconProgressCheck} label={t('status', 'Status')} cell={false}>
        <span className="px-2">
          <StatusBadge status={survey.status} />
        </span>
      </PanelField>
      <InfoRow icon={IconUsers} label={t('survey-votes', 'Votes')}>
        {survey.voteCount}
      </InfoRow>
      <InfoRow icon={IconSend} label={t('survey-sent', 'Sent')}>
        {survey.sentCount}
      </InfoRow>
    </PanelSection>
  );
};

/** The Detail tab: the survey at a glance; its own page sets it up. */
export const SurveyDetail = ({ contentId }: TRecordSlotProps) => {
  const survey = useSurvey(contentId);

  if (survey.isPending) return <PanelSkeleton />;

  if (survey.isError)
    return (
      <p role="alert" className="p-3 text-xs text-destructive-text">
        {survey.error.message}
      </p>
    );

  return <Overview survey={survey.data} />;
};

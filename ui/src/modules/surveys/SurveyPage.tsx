import {
  IconActivity,
  IconChartBar,
  IconChecklist,
  IconDots,
  IconListCheck,
  IconSettings,
} from '@tabler/icons-react';
import { Button, RecordTimeline, useFormat } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { PLUGIN } from '~/plugin.ts';
import { ChannelLabel } from '~/shared/ChannelSelect.tsx';
import { AppHeader } from '~/shared/Header.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import {
  RecordWorkspace,
  WorkspaceHead,
  WorkspaceNav,
  type WorkspaceSection,
} from '~/shared/RecordWorkspace.tsx';
import { StatusBadge, useSurveyActions } from './SurveyCells.tsx';
import { SurveyQuestions } from './SurveyQuestions.tsx';
import { SurveyResults } from './SurveyResults.tsx';
import { SurveySettings } from './SurveySettings.tsx';
import {
  type Survey,
  SURVEY_SECTIONS,
  type SurveySection,
  SURVEYS_PATH,
  surveyPath,
  useSurvey,
} from './useSurveys.ts';

/** The sections' names, icons and counts, in the member's language. */
const useSections = (id: string, survey: Survey | undefined) => {
  const { t } = useTranslation('frontline');
  const to = (section: SurveySection) => surveyPath(id, section);

  return {
    questions: {
      to: to('questions'),
      label: t('survey-questions', 'Questions'),
      icon: IconListCheck,
      count: survey?.steps.length,
    },
    settings: { to: to('settings'), label: t('settings', 'Settings'), icon: IconSettings },
    results: {
      to: to('results'),
      label: t('survey-results', 'Results'),
      icon: IconChartBar,
      count: survey?.voteCount,
    },
    activity: { to: to('activity'), label: t('activity', 'Activity'), icon: IconActivity },
  } satisfies Record<SurveySection, WorkspaceSection>;
};

/** The column's foot: how many votes the survey got, and how often it was sent. */
const Stats = ({ survey }: { survey: Survey }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  return (
    <dl className="grid grid-cols-2 gap-2 border-t px-4 py-3 text-xs">
      <div>
        <dt className="text-muted-foreground">{t('survey-votes', 'Votes')}</dt>
        <dd className="text-sm font-medium tabular-nums">{format.number(survey.voteCount)}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">{t('survey-sent', 'Sent')}</dt>
        <dd className="text-sm font-medium tabular-nums">{format.number(survey.sentCount)}</dd>
      </div>
    </dl>
  );
};

const Section = ({ section, survey }: { section: SurveySection; survey: Survey }) => {
  switch (section) {
    case 'settings':
      return <SurveySettings key={survey.id} survey={survey} />;
    case 'results':
      return <SurveyResults survey={survey} />;
    case 'activity':
      // Core's timeline of the survey: its notes, and what changed, from its events.
      return <RecordTimeline type={`${PLUGIN}.survey`} id={survey.id} />;
    default:
      return <SurveyQuestions survey={survey} />;
  }
};

const WIDTH = {
  questions: 'wide',
  settings: 'settings',
  results: 'settings',
  activity: 'settings',
} as const;

/**
 * The header's menu, for the channel's admins: move it between statuses, or delete it and go back
 * to the list.
 */
const SurveyMenu = ({ survey }: { survey: Survey }) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();

  const actions = useSurveyActions(survey, () => void navigate(SURVEYS_PATH)).filter(
    (action) => !SURVEY_SECTIONS.some((section) => section === action.value),
  );

  if (actions.length === 0) return null;

  return (
    <ActionsMenu
      trigger={
        <Button variant="outline" size="icon" aria-label={t('survey-menu', 'Survey actions')}>
          <IconDots />
        </Button>
      }
      actions={actions}
    />
  );
};

/**
 * A survey on a page of its own: its sections in a column (Questions, Settings, Results,
 * Activity) beside the open one. Questions shows the survey as a voter reads it.
 */
export const SurveyPage = () => {
  const { t } = useTranslation('frontline');
  const { id = '', section: param } = useParams();
  const section = SURVEY_SECTIONS.find((one) => one === param) ?? 'questions';
  const survey = useSurvey(id);
  const sections = useSections(id, survey.data);

  return (
    <RecordWorkspace
      header={
        <AppHeader
          icon={IconChecklist}
          app={{ label: t('surveys', 'Surveys'), to: SURVEYS_PATH }}
          levels={[
            { label: survey.data?.title ?? '…', to: surveyPath(id) },
            { label: sections[section].label },
          ]}
        >
          {survey.data && <SurveyMenu survey={survey.data} />}
        </AppHeader>
      }
      error={survey.error}
      retry={() => void survey.refetch()}
      width={WIDTH[section]}
      nav={
        survey.data && (
          <WorkspaceNav
            label={t('survey', 'Survey')}
            head={
              <WorkspaceHead
                to={surveyPath(id)}
                mark={<IconChecklist />}
                title={survey.data.title}
                badges={
                  <>
                    <StatusBadge status={survey.data.status} />
                    <span className="text-xs text-muted-foreground">
                      <ChannelLabel id={survey.data.channelId} />
                    </span>
                  </>
                }
              />
            }
            sections={SURVEY_SECTIONS.map((one) => sections[one])}
            foot={<Stats survey={survey.data} />}
          />
        )
      }
    >
      {survey.data && <Section section={section} survey={survey.data} />}
    </RecordWorkspace>
  );
};

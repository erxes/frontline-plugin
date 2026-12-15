import {
  IconArchive,
  IconChartBar,
  IconCheck,
  IconListCheck,
  IconRestore,
  IconSettings,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { Badge, buttonVariants } from 'erxes-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import type { RowAction } from '~/shared/Records.tsx';
import {
  MOVES,
  type Survey,
  type SurveyStatus,
  surveyPath,
  useDeleteSurveys,
  useSetSurveyStatus,
  useStatusNames,
} from './useSurveys.ts';

const badges = {
  pending: 'warning',
  active: 'success',
  rejected: 'destructive',
  archived: 'muted',
} as const satisfies Record<SurveyStatus, string>;

/** The status as a badge. */
export const StatusBadge = ({ status }: { status: SurveyStatus }) => (
  <Badge variant={badges[status]}>{useStatusNames()[status]}</Badge>
);

/** The title opens the survey's own page. */
export const SurveyTitle = ({ survey, question }: { survey: Survey; question?: string }) => (
  <Link
    to={surveyPath(survey.id)}
    aria-label={survey.title}
    title={question ? `${survey.title}\n${question}` : survey.title}
    className={buttonVariants({ variant: 'ghost', className: 'min-w-0 justify-start h-auto' })}
  >
    <span className="min-w-0">
      <span className="block truncate">{survey.title}</span>
      {question && (
        <span className="block truncate text-xs font-normal text-muted-foreground">{question}</span>
      )}
    </span>
  </Link>
);

/** What a move to each status is called and drawn with. */
const useMoveLabels = (): Record<SurveyStatus, { label: string; icon: ReactNode }> => {
  const { t } = useTranslation('frontline');

  return {
    pending: { label: t('survey-send-back', 'Send back for review'), icon: null },
    active: { label: t('activate', 'Activate'), icon: <IconRestore /> },
    rejected: { label: t('survey-reject', 'Reject'), icon: <IconX /> },
    archived: { label: t('archive', 'Archive'), icon: <IconArchive /> },
  };
};

/**
 * What a member does with a survey: open its questions, settings or results, and for its channel's
 * admins approve or reject a request, archive or reactivate it, and delete it, then `onDeleted`.
 */
export const useSurveyActions = (
  survey: Pick<Survey, 'id' | 'status' | 'canManage'>,
  onDeleted?: () => void,
): RowAction[] => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const labels = useMoveLabels();
  const setStatus = useSetSurveyStatus();
  const { deleteSurveys } = useDeleteSurveys();

  const pages: RowAction[] = [
    {
      value: 'questions',
      icon: <IconListCheck />,
      label: t('survey-questions', 'Questions'),
      onSelect: () => void navigate(surveyPath(survey.id)),
    },
    {
      value: 'settings',
      icon: <IconSettings />,
      label: t('settings', 'Settings'),
      onSelect: () => void navigate(surveyPath(survey.id, 'settings')),
    },
    {
      value: 'results',
      icon: <IconChartBar />,
      label: t('survey-results', 'Results'),
      onSelect: () => void navigate(surveyPath(survey.id, 'results')),
    },
  ];

  if (!survey.canManage) return pages;

  return [
    ...pages,
    ...MOVES[survey.status].map((status) => ({
      value: status,
      icon:
        survey.status === 'pending' && status === 'active' ? <IconCheck /> : labels[status].icon,
      label:
        survey.status === 'pending' && status === 'active'
          ? t('survey-approve', 'Approve')
          : labels[status].label,
      onSelect: () => setStatus.mutate({ ids: [survey.id], status }),
    })),
    {
      value: 'delete',
      icon: <IconTrash />,
      label: t('delete', 'Delete'),
      onSelect: () => void deleteSurveys([survey.id], onDeleted),
    },
  ];
};

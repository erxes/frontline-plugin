import { IconDots } from '@tabler/icons-react';
import {
  Button,
  PanelSection,
  Skeleton,
  type TRecordSlotProps,
  useFormat,
  RecordFacts,
  RecordNextStep,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { PanelSkeleton, PageLink, PanelError, RecordMeta } from '~/shared/Panel.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import { StatusBadge, useFormActions, useSetFormStatus } from './FormCells.tsx';
import { type Form, formPath, useForm, useFormFields } from './useForms.ts';
import { ChannelLink } from '~/shared/ChannelSelect.tsx';

/** The form's name; its own page renames it. */
export const FormTitle = ({ contentId }: TRecordSlotProps) => {
  const form = useForm(contentId);

  if (form.isPending) return <Skeleton className="h-5 w-40" />;

  return form.data?.name ?? form.error?.message;
};

/** Under the name: whether visitors can send it, and the channel it brings them to. */
export const FormSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { data: form } = useForm(contentId);

  if (!form) return null;

  return (
    <>
      <StatusBadge status={form.status} />
      <ChannelLink id={form.channelId} />
    </>
  );
};

/** How the form does, and for an archived one, taking answers again. */
export const FormSummary = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const { data: form } = useForm(contentId);
  const setStatus = useSetFormStatus();

  if (!form) return null;

  return (
    <>
      <RecordFacts
        facts={[
          { label: t('form-views', 'Views'), value: format.number(form.viewCount) },
          {
            label: t('form-submissions', 'Submissions'),
            value: format.number(form.submissionCount),
          },
          { label: t('form-contacts', 'Contacts'), value: format.number(form.contactsGathered) },
        ]}
      />
      {form.status === 'archived' && form.canManage && (
        <RecordNextStep text={t('form-archived-note', 'Visitors cannot open or send it')}>
          <Button
            size="lg"
            disabled={setStatus.isPending}
            onClick={() => setStatus.mutate({ ids: [form.id], status: 'active' })}
          >
            {t('activate', 'Activate')}
          </Button>
        </RecordNextStep>
      )}
    </>
  );
};

const FormMenu = ({ form }: { form: Form }) => {
  const { t } = useTranslation('frontline');

  return (
    <ActionsMenu
      trigger={
        <Button variant="ghost" size="icon" aria-label={t('form-menu', 'Form actions')}>
          <IconDots />
        </Button>
      }
      actions={useFormActions(form)}
    />
  );
};

/** The header's menu: the builder and submissions, and for admins duplicate, archive and delete. */
export const FormActions = ({ contentId }: TRecordSlotProps) => {
  const form = useForm(contentId).data;

  return form ? <FormMenu form={form} /> : null;
};

/** The form's page sections, with how many fields and submissions, then its history. */
const Overview = ({ form }: { form: Form }) => {
  const { t } = useTranslation('frontline');
  const fields = useFormFields(form.id).data;

  return (
    <>
      <PanelSection title={t('form-overview', 'Overview')}>
        <PageLink
          to={formPath(form.id)}
          label={t('form-fields', 'Fields')}
          count={fields?.length ?? '…'}
        />
        <PageLink to={formPath(form.id, 'settings')} label={t('settings', 'Settings')} />
        <PageLink to={formPath(form.id, 'install')} label={t('form-install', 'Install')} />
        <PageLink
          to={formPath(form.id, 'submissions')}
          label={t('form-submissions', 'Submissions')}
          count={form.submissionCount}
        />
      </PanelSection>
      <RecordMeta
        createdBy={form.createdBy}
        createdAt={form.createdAt}
        updatedAt={form.updatedAt}
      />
    </>
  );
};

/** The Detail tab: the form at a glance; its own page sets it up. */
export const FormDetail = ({ contentId }: TRecordSlotProps) => {
  const form = useForm(contentId);

  if (form.isPending) return <PanelSkeleton />;

  if (form.isError) return <PanelError>{form.error.message}</PanelError>;

  return <Overview form={form.data} />;
};

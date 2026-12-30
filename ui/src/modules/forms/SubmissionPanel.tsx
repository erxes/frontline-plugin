import { IconDots, IconForms, IconMessage, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  PanelField,
  PanelSection,
  Skeleton,
  type TRecordSlotProps,
  useFormat,
  TextField,
  RecordLink,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { InfoRow, PanelSkeleton, PageLink, ReadOnly, PanelError } from '~/shared/Panel.tsx';
import { ContactChip } from '~/shared/Person.tsx';
import { ActionsMenu, useConfirmDelete } from '~/shared/Records.tsx';
import { useAnswerText } from './answers.ts';
import { DraftAttachment } from '~/shared/drafts.ts';
import { type Attachment, FileList, FilePicker } from '~/shared/Files.tsx';
import {
  type FormField,
  formPath,
  type Submission,
  useForm,
  useFormChange,
  useFormFields,
} from './useForms.ts';
import { FormInput } from './FormPreview.tsx';
import { SELECT_TYPES } from './fieldTypes.ts';
import { FORM_TYPE } from '~/plugin.ts';

const useSubmission = (id: string) =>
  useQuery(orpc.forms.submissions.get.queryOptions({ input: { id } }));

/** Asks for "delete" to be typed, then deletes the submissions with their answers. */
export const useDeleteSubmissions = () => {
  const { t } = useTranslation('frontline');
  const confirm = useConfirmDelete();
  const remove = useMutation(orpc.forms.submissions.remove.mutationOptions(useFormChange()));

  const deleteSubmissions = async (ids: string[], done?: () => void) => {
    await confirm(
      t('delete-submissions-confirm', {
        defaultValue_one: 'Delete this submission?',
        defaultValue_other: 'Delete {{count}} submissions?',
        count: ids.length,
      }),
    );
    remove.mutate({ ids }, { onSuccess: done });
  };

  return { deleteSubmissions, isPending: remove.isPending };
};

/** When it was sent, which is what tells one submission from another. */
export const SubmissionTitle = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const submission = useSubmission(contentId);

  if (submission.isPending) return <Skeleton className="h-5 w-40" />;

  return submission.data
    ? t('submission-of', 'Sent {{at}}', { at: format.dateTime(submission.data.createdAt) })
    : submission.error?.message;
};

/** Under it: who sent it, and through which form. */
export const SubmissionSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { data: submission } = useSubmission(contentId);
  const { data: form } = useForm(submission?.formId ?? '');

  if (!submission) return null;

  return (
    <>
      {submission.customerId && <ContactChip contentId={submission.customerId} />}
      {form && (
        <RecordLink look="chip" record={{ contentType: FORM_TYPE, contentId: form.id }}>
          <IconForms className="size-4 shrink-0" />
          <span className="truncate">{form.name}</span>
        </RecordLink>
      )}
    </>
  );
};

/** The header's menu, for the form's admins: delete it. */
export const SubmissionActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const submission = useSubmission(contentId).data;
  const form = useForm(submission?.formId ?? '').data;
  const { deleteSubmissions } = useDeleteSubmissions();

  if (!submission || !form?.canManage) return null;

  return (
    <ActionsMenu
      trigger={
        <Button variant="ghost" size="icon" aria-label={t('submission-menu', 'Submission actions')}>
          <IconDots />
        </Button>
      }
      actions={[
        {
          value: 'delete',
          icon: <IconTrash />,
          label: t('delete', 'Delete'),
          onSelect: () => void deleteSubmissions([submission.id]),
        },
      ]}
    />
  );
};

type Answer = Parameters<typeof orpc.forms.submissions.update.call>[0]['value'];

/** Queue edits and apply each upload to the files the previous save returned. */
const useAnswerChange = (id: string, fieldId: string) => {
  const cache = useQueryClient();
  const key = orpc.forms.submissions.get.queryKey({ input: { id } });
  const change = useFormChange();

  return useMutation({
    scope: { id: `frontline-submission.${id}` },
    mutationFn: (next: Answer | ((files: Attachment[]) => Attachment[])) => {
      const value =
        typeof next === 'function'
          ? next(DraftAttachment.array().parse(cache.getQueryData(key)?.answers[fieldId] ?? []))
          : next;

      return orpc.forms.submissions.update.call({ id, fieldId, value });
    },
    onSuccess: (saved) => {
      cache.setQueryData(key, saved);
      change.onSuccess();
    },
    onError: change.onError,
  });
};

/** Use the field definition even when the visitor left the answer blank. */
const AnswerRow = ({ submission, field }: { submission: Submission; field: FormField }) => {
  const { t } = useTranslation('frontline');
  const answerText = useAnswerText();
  const { mutate: save, isPending } = useAnswerChange(submission.id, field.id);
  const value = submission.answers[field.id];
  const text = answerText(value);

  const avatar = field.type === 'core:customer:avatar';

  if (avatar || field.type === 'file') {
    const files = DraftAttachment.array().safeParse(value ?? []).data;

    return (
      <PanelField icon={IconMessage} label={field.label ?? ''} cell={false}>
        {files ? (
          <fieldset disabled={isPending} className="flex min-w-0 flex-col gap-1">
            <FileList
              files={files}
              onRemove={(file) =>
                save((current) => current.filter((item) => item.url !== file.url))
              }
            />
            {files.length < (avatar ? 1 : 10) && (
              <FilePicker
                label={t('attach-file', 'Attach file')}
                accept={avatar ? 'image/*' : undefined}
                multiple={!avatar && files.length < 9}
                onUploaded={(file) => save((current) => [...current, file])}
              />
            )}
          </fieldset>
        ) : (
          text
        )}
      </PanelField>
    );
  }

  if (SELECT_TYPES.includes(field.type) || ['radio', 'boolean', 'check'].includes(field.type))
    return (
      <PanelField icon={IconMessage} label={field.label ?? ''} cell={false}>
        <fieldset disabled={isPending} className="flex min-w-0 flex-col gap-1">
          <FormInput field={field} value={value} onChange={save} />
          {value !== undefined && (
            <Button variant="ghost" className="self-start" onClick={() => save(null)}>
              {t('clear', 'Clear')}
            </Button>
          )}
        </fieldset>
      </PanelField>
    );

  return (
    <PanelField icon={IconMessage} label={field.label ?? ''} cell>
      <TextField
        scope={`frontline-submission.${submission.id}.${field.id}`}
        value={text}
        placeholder={field.label ?? ''}
        onSave={(next) => {
          const trimmed = next.trim();

          if (trimmed === text) return;

          const number = Number(trimmed);

          save(
            !trimmed ? null : field.type === 'number' && Number.isFinite(number) ? number : trimmed,
          );
        }}
      />
    </PanelField>
  );
};

/** Answers to fields since removed from the form, as they were sent. */
const RemovedAnswers = ({
  submission,
  fields,
}: {
  submission: Submission;
  fields: FormField[];
}) => {
  const { t } = useTranslation('frontline');
  const answerText = useAnswerText();
  const known = new Set(fields.map((field) => field.id));
  const removed = Object.entries(submission.answers).filter(([fieldId]) => !known.has(fieldId));

  if (removed.length === 0) return null;

  return (
    <PanelSection title={t('submission-removed-fields', 'Removed fields')}>
      {removed.map(([fieldId, value], index) => (
        <InfoRow
          key={fieldId}
          icon={IconMessage}
          label={t('submission-removed-field', 'Removed field {{n}}', { n: index + 1 })}
        >
          {answerText(value)}
        </InfoRow>
      ))}
    </PanelSection>
  );
};

const SubmissionFields = ({ submission }: { submission: Submission }) => {
  const { t } = useTranslation('frontline');
  const form = useForm(submission.formId).data;
  const fields = useFormFields(submission.formId).data ?? [];

  return (
    <>
      <ReadOnly when={!form?.canManage}>
        <PanelSection title={t('submission-answers', 'Answers')}>
          {fields.map((field) => (
            <AnswerRow key={field.id} submission={submission} field={field} />
          ))}
        </PanelSection>
      </ReadOnly>
      <RemovedAnswers submission={submission} fields={fields} />
      <PanelSection title={t('form', 'Form')}>
        <PageLink
          to={formPath(submission.formId, 'submissions')}
          label={t('all-submissions', 'All submissions')}
          count={form?.submissionCount}
        />
      </PanelSection>
    </>
  );
};

/** The Detail tab: each answer, then the form's other submissions. */
export const SubmissionDetail = ({ contentId }: TRecordSlotProps) => {
  const submission = useSubmission(contentId);

  if (submission.isPending) return <PanelSkeleton />;

  if (submission.isError) return <PanelError>{submission.error.message}</PanelError>;

  return <SubmissionFields submission={submission.data} />;
};

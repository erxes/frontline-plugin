import {
  IconAlertSquareRounded,
  IconBuildingStore,
  IconSitemap,
  IconEye,
  IconCalendarBolt,
  IconCalendarX,
  IconGitBranch,
  IconProgressCheck,
  IconTag,
  IconUser,
  IconUserCircle,
} from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  DatePicker,
  PanelFormLayout,
  PanelFormRow,
  Select,
  type TRecordDraftProps,
  textOf,
} from 'erxes-ui';
import { type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { channelsQuery } from '~/shared/reference.ts';
import { orpc } from '~/orpc.ts';
import { useDiscard } from '~/shared/drafts.ts';
import { MemberSelect, MembersField } from '~/shared/MemberPicker.tsx';
import { TagsField } from '~/shared/Pickers.tsx';
import { PrioritySelect, StatusSelect } from './TicketCells.tsx';
import { DraftContent, dayOf } from './TicketFields.tsx';
import { ContactField, TeamField, ticketTags } from './TicketLinks.tsx';
import { PropertyRows } from './TicketProperties.tsx';
import { useChoices, useTicketChange } from './queries.ts';
import { type TicketDraft, useTicketForm, written } from './ticketDraft.ts';

/** The pipelines of the member's channels, each after its channel's name. */
const PipelineSelect = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (pipelineId: string) => void;
}) => {
  const { t } = useTranslation('frontline');
  const { pipelines, statuses } = useChoices();
  const channels = useQuery(channelsQuery).data?.channels ?? [];
  const channelName = new Map(channels.map((channel) => [channel.id, channel.name]));

  // A member in one channel picks by pipeline alone.
  const labelOf = (pipeline: { channelId: string; name: string }) =>
    channels.length < 2
      ? pipeline.name
      : `${channelName.get(pipeline.channelId) ?? ''} › ${pipeline.name}`;

  return (
    <Select value={value} onValueChange={(next) => next && onChange(next)}>
      <Select.Trigger aria-label={t('pipeline', 'Pipeline')}>
        <Select.Value placeholder={t('pipeline', 'Pipeline')} />
      </Select.Trigger>
      <Select.Content>
        {pipelines.map((pipeline) => (
          <Select.Item
            key={pipeline.id}
            value={pipeline.id}
            disabled={
              !statuses.some((status) => status.pipelineId === pipeline.id && status.canMove)
            }
          >
            {labelOf(pipeline)}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
};

/**
 * The draft's pipeline and its status; an empty status files it under the pipeline's first.
 * `missing` says to pick a pipeline, after Save without one.
 */
const FilingRows = ({
  pipelineId,
  statusId,
  missing,
  onPipeline,
  onStatus,
}: {
  pipelineId: string;
  statusId: string;
  missing: boolean;
  onPipeline: (pipelineId: string) => void;
  onStatus: (statusId: string) => void;
}) => {
  const { t } = useTranslation('frontline');
  const { pipelines, statuses } = useChoices();

  const error =
    pipelines.length === 0 || !statuses.some((status) => status.canMove)
      ? t('ticket-pipeline-first', 'Add a pipeline to one of your channels first.')
      : missing && !pipelineId
        ? t('pick-pipeline', 'Pick a pipeline.')
        : undefined;

  return (
    <>
      <PanelFormRow label={t('pipeline', 'Pipeline')} icon={IconGitBranch} required error={error}>
        <PipelineSelect value={pipelineId} onChange={onPipeline} />
      </PanelFormRow>
      <PanelFormRow label={t('status', 'Status')} icon={IconProgressCheck}>
        <StatusSelect
          pipelineId={pipelineId}
          value={statusId}
          onChange={onStatus}
          label={t('status-first-when-empty', 'The first status')}
        />
      </PanelFormRow>
    </>
  );
};

/** What a new ticket is planned with, beside its filing and name. */
type Plan = Pick<TicketDraft, 'priority' | 'assigneeId' | 'startDate' | 'targetDate'>;

/** The draft's priority, assignee and dates; each change patches `plan`. */
const PlanRows = ({ plan, onChange }: { plan: Plan; onChange: (patch: Partial<Plan>) => void }) => {
  const { t } = useTranslation('frontline');

  return (
    <>
      <PanelFormRow label={t('priority', 'Priority')} icon={IconAlertSquareRounded}>
        <PrioritySelect
          value={plan.priority}
          onChange={(priority) => onChange({ priority })}
          label={t('priority', 'Priority')}
        />
      </PanelFormRow>
      <PanelFormRow label={t('assignee', 'Assignee')} icon={IconUser}>
        <MemberSelect
          value={plan.assigneeId}
          onValueChange={(assigneeId) => onChange({ assigneeId })}
          noneLabel={t('no-assignee', 'No assignee')}
          placeholder={t('no-assignee', 'No assignee')}
        />
      </PanelFormRow>
      <PanelFormRow label={t('start-date', 'Start date')} icon={IconCalendarBolt}>
        <DatePicker
          value={plan.startDate ?? undefined}
          onChange={(day) => onChange({ startDate: dayOf(day) })}
          maxDate={plan.targetDate ?? undefined}
          placeholder={t('start-date', 'Start date')}
          clearable
        />
      </PanelFormRow>
      <PanelFormRow label={t('target-date', 'Target date')} icon={IconCalendarX}>
        <DatePicker
          value={plan.targetDate ?? undefined}
          onChange={(day) => onChange({ targetDate: dayOf(day) })}
          minDate={plan.startDate ?? undefined}
          placeholder={t('target-date', 'Target date')}
          clearable
        />
      </PanelFormRow>
    </>
  );
};

/** A new ticket's tags and the properties its pipeline shows. */
type Labels = Pick<
  TicketDraft,
  'tagIds' | 'propertiesData' | 'branchId' | 'departmentId' | 'subscribedUserIds'
>;

const LabelRows = ({
  pipelineId,
  labels,
  onChange,
}: {
  pipelineId: string;
  labels: Labels;
  onChange: (patch: Partial<Labels>) => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <>
      <PanelFormRow label={t('tags', 'Tags')} icon={IconTag}>
        <TagsField
          tags={ticketTags}
          value={labels.tagIds}
          onChange={(tagIds) => onChange({ tagIds })}
        />
      </PanelFormRow>
      <PanelFormRow label={t('branch', 'Branch')} icon={IconBuildingStore}>
        <TeamField
          kind="branch"
          label={t('branch', 'Branch')}
          value={labels.branchId}
          onChange={(branchId) => onChange({ branchId })}
        />
      </PanelFormRow>
      <PanelFormRow label={t('department', 'Department')} icon={IconSitemap}>
        <TeamField
          kind="department"
          label={t('department', 'Department')}
          value={labels.departmentId}
          onChange={(departmentId) => onChange({ departmentId })}
        />
      </PanelFormRow>
      <PanelFormRow label={t('followers', 'Followers')} icon={IconEye}>
        <MembersField
          label={t('followers', 'Followers')}
          value={labels.subscribedUserIds}
          onValueChange={(subscribedUserIds) => onChange({ subscribedUserIds })}
        />
      </PanelFormRow>
      <PropertyRows
        pipelineId={pipelineId}
        values={labels.propertiesData}
        onChange={(propertiesData) => onChange({ propertiesData })}
      />
    </>
  );
};

/** Keep the draft until creation succeeds or the member discards it. */
export const TicketNew = ({ defaults, onCreated, onCancel }: TRecordDraftProps) => {
  const { t } = useTranslation('frontline');

  const { draft, remember, starts, pipelineId, statusId, fields, save, pickPipeline } =
    useTicketForm(defaults);

  const rest = fields;
  const discard = useDiscard(written(draft.value), draft.clear, onCancel);
  const [missing, setMissing] = useState(false);
  const { onSuccess } = useTicketChange();

  const create = useMutation(
    orpc.tickets.create.mutationOptions({
      onSuccess: (ticket) => {
        remember();
        draft.clear();
        onSuccess();
        onCreated(ticket.id);
      },
    }),
  );

  // onSubmit rather than a form action, which would clear the fields when the API refuses them.
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMissing(!pipelineId);
    const missingField = event.currentTarget.querySelector('[data-required-empty]');

    if (missingField && pipelineId) {
      const group = missingField.closest('details');

      if (group) group.open = true;
      missingField.querySelector<HTMLElement>('button, input, [tabindex]')?.focus();

      return;
    }

    if (pipelineId) create.mutate({ pipelineId, statusId: statusId || undefined, ...fields });
  };

  return (
    <form
      key={starts}
      onSubmit={submit}
      onChange={(event) => save({ name: textOf(new FormData(event.currentTarget).get('name')) })}
      className="flex min-h-0 flex-1 flex-col"
    >
      <PanelFormLayout
        onCancel={() => void discard()}
        saving={create.isPending}
        saveLabel={t('create-ticket', 'Create ticket')}
      >
        <DraftContent fields={fields} save={save} />
        <FilingRows
          pipelineId={pipelineId}
          statusId={statusId}
          missing={missing}
          onPipeline={pickPipeline}
          onStatus={(next) => save({ statusId: next })}
        />
        <PanelFormRow label={t('customer', 'Customer')} icon={IconUserCircle}>
          <ContactField
            contentType="core:customer"
            label={t('customer', 'Customer')}
            value={rest.customerId}
            onChange={(customerId) => save({ customerId })}
          />
        </PanelFormRow>
        <PlanRows plan={rest} onChange={save} />
        <LabelRows pipelineId={pipelineId} labels={rest} onChange={save} />

        {create.error && (
          <p role="alert" className="text-xs text-destructive-text">
            {create.error.message}
          </p>
        )}
      </PanelFormLayout>
    </form>
  );
};

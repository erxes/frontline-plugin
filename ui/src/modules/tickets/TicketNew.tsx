import { useMutation, useQuery } from '@tanstack/react-query';
import {
  DateField,
  PanelFormColumns,
  PanelFormLayout,
  PanelFormMore,
  PanelFormRow,
  Select,
  type TRecordDraftProps,
  textOf,
} from 'erxes-ui';
import { type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { channelsQuery } from '~/shared/reference.ts';
import { orpc } from '~/orpc.ts';
import { fromIsoDay, isoDayOf } from '~/shared/days.ts';
import { useDiscard } from '~/shared/drafts.ts';
import { MemberSelect } from '~/shared/MemberPicker.tsx';
import { MembersField } from '~/shared/MembersField.tsx';
import { PanelError } from '~/shared/Panel.tsx';
import { TagsField } from '~/shared/Pickers.tsx';
import { TextRow } from '~/shared/TextRow.tsx';
import { PrioritySelect, StatusSelect } from './TicketCells.tsx';
import { DraftDescription, DraftFiles } from './TicketFields.tsx';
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
    <PanelFormColumns>
      <PanelFormRow label={t('pipeline', 'Pipeline')} required error={error}>
        <PipelineSelect value={pipelineId} onChange={onPipeline} />
      </PanelFormRow>
      <PanelFormRow label={t('status', 'Status')}>
        <StatusSelect
          pipelineId={pipelineId}
          value={statusId}
          onChange={onStatus}
          label={t('status-first-when-empty', 'The first status')}
        />
      </PanelFormRow>
    </PanelFormColumns>
  );
};

type DraftRows = {
  fields: ReturnType<typeof useTicketForm>['fields'];
  save: (patch: Partial<TicketDraft>) => void;
};

/** The draft's priority and assignee. */
const WorkRows = ({ fields, save }: DraftRows) => {
  const { t } = useTranslation('frontline');

  return (
    <PanelFormColumns>
      <PanelFormRow label={t('priority', 'Priority')}>
        <PrioritySelect
          value={fields.priority}
          onChange={(priority) => save({ priority })}
          label={t('priority', 'Priority')}
        />
      </PanelFormRow>
      <PanelFormRow label={t('assignee', 'Assignee')}>
        <MemberSelect
          value={fields.assigneeId}
          onValueChange={(assigneeId) => save({ assigneeId })}
          noneLabel={t('no-assignee', 'No assignee')}
          placeholder={t('no-assignee', 'No assignee')}
        />
      </PanelFormRow>
    </PanelFormColumns>
  );
};

/** The draft's start and target days. */
const PlanRows = ({ fields, save }: DraftRows) => {
  const { t } = useTranslation('frontline');
  const start = isoDayOf(fields.startDate);
  const target = isoDayOf(fields.targetDate);

  return (
    <PanelFormColumns>
      <PanelFormRow label={t('start-date', 'Start date')}>
        <DateField
          value={start}
          max={target ?? undefined}
          onSave={(day) => save({ startDate: fromIsoDay(day) })}
          placeholder={t('set-date', 'Set a date')}
        />
      </PanelFormRow>
      <PanelFormRow label={t('target-date', 'Target date')}>
        <DateField
          value={target}
          min={start ?? undefined}
          onSave={(day) => save({ targetDate: fromIsoDay(day) })}
          placeholder={t('set-date', 'Set a date')}
        />
      </PanelFormRow>
    </PanelFormColumns>
  );
};

/** The draft's tags, branch, department and followers. */
const LabelRows = ({ fields, save }: DraftRows) => {
  const { t } = useTranslation('frontline');

  return (
    <>
      <PanelFormRow label={t('tags', 'Tags')}>
        <TagsField
          tags={ticketTags}
          value={fields.tagIds}
          onChange={(tagIds) => save({ tagIds })}
        />
      </PanelFormRow>
      <PanelFormColumns>
        <PanelFormRow label={t('branch', 'Branch')}>
          <TeamField
            kind="branch"
            label={t('branch', 'Branch')}
            value={fields.branchId}
            onChange={(branchId) => save({ branchId })}
          />
        </PanelFormRow>
        <PanelFormRow label={t('department', 'Department')}>
          <TeamField
            kind="department"
            label={t('department', 'Department')}
            value={fields.departmentId}
            onChange={(departmentId) => save({ departmentId })}
          />
        </PanelFormRow>
      </PanelFormColumns>
      <PanelFormRow label={t('followers', 'Followers')}>
        <MembersField
          label={t('followers', 'Followers')}
          value={fields.subscribedUserIds}
          onValueChange={(subscribedUserIds) => save({ subscribedUserIds })}
        />
      </PanelFormRow>
    </>
  );
};

/**
 * A new ticket in core's side panel: its name, pipeline, description, customer and who takes it,
 * the fields its pipeline asks for, then the rest folded. The draft stays until creation succeeds
 * or the member discards it.
 */
export const TicketNew = ({ defaults, onCreated, onCancel }: TRecordDraftProps) => {
  const { t } = useTranslation('frontline');

  const { draft, remember, starts, pipelineId, statusId, fields, save, pickPipeline } =
    useTicketForm(defaults);

  const discard = useDiscard(written(draft.value), draft.clear, onCancel);
  const [submitted, setSubmitted] = useState(false);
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
    setSubmitted(true);

    // A field the pipeline requires, left empty: it says so, and takes focus.
    const emptyField = event.currentTarget.querySelector('[data-required-empty]');

    if (emptyField && pipelineId) {
      emptyField.querySelector<HTMLElement>('button, input, textarea, [tabindex]')?.focus();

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
        <TextRow label={t('name', 'Name')} name="name" defaultValue={fields.name} required />
        <FilingRows
          pipelineId={pipelineId}
          statusId={statusId}
          missing={submitted}
          onPipeline={pickPipeline}
          onStatus={(next) => save({ statusId: next })}
        />
        <DraftDescription fields={fields} save={save} />
        <PanelFormRow label={t('customer', 'Customer')}>
          <ContactField
            kind="customer"
            value={fields.customerId}
            onChange={(customerId) => save({ customerId })}
          />
        </PanelFormRow>
        <WorkRows fields={fields} save={save} />
        <PropertyRows
          pipelineId={pipelineId}
          values={fields.propertiesData}
          submitted={submitted}
          onChange={(propertiesData) => save({ propertiesData })}
        />
        <PanelFormMore>
          <PlanRows fields={fields} save={save} />
          <DraftFiles fields={fields} save={save} />
          <LabelRows fields={fields} save={save} />
        </PanelFormMore>
        {create.error && <PanelError bare>{create.error.message}</PanelError>}
      </PanelFormLayout>
    </form>
  );
};

import {
  IconAlarm,
  IconAlertSquareRounded,
  IconCalendarBolt,
  IconCalendarX,
  IconClockCheck,
  IconUser,
  IconUsers,
  IconWorld,
} from '@tabler/icons-react';
import {
  DateField,
  Editor,
  PanelDescriptionField,
  PanelField,
  PanelFormRow,
  PanelSection,
  useFormat,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { fromIsoDay, isoDayOf } from '~/shared/days.ts';
import { FileList, FilePicker } from '~/shared/Files.tsx';
import { MembersField } from '~/shared/MembersField.tsx';
import { InfoRow, ReadOnly, SwitchRow } from '~/shared/Panel.tsx';
import { PrioritySelect } from './TicketCells.tsx';
import type { useTicketForm } from './ticketDraft.ts';
import { type Ticket, useChoices, useEditTicket } from './queries.ts';

type DraftProps = Pick<ReturnType<typeof useTicketForm>, 'fields' | 'save'>;

/** A new ticket's description, in core's editor. */
export const DraftDescription = ({ fields, save }: DraftProps) => {
  const { t } = useTranslation('frontline');

  return (
    <PanelFormRow label={t('description', 'Description')}>
      <Editor
        initialContent={fields.description}
        onChange={(description) => save({ description })}
        label={t('description', 'Description')}
        variant="outline"
        className="min-h-24"
      />
    </PanelFormRow>
  );
};

/** A new ticket's files. */
export const DraftFiles = ({ fields: { attachments }, save }: DraftProps) => {
  const { t } = useTranslation('frontline');

  return (
    <PanelFormRow label={t('files', 'Files')}>
      <div className="flex min-w-0 flex-col gap-2">
        <FileList
          files={attachments}
          onRemove={(file) => save({ attachments: attachments.filter((item) => item !== file) })}
        />
        <FilePicker
          label={t('attach-file', 'Attach a file')}
          onUploaded={(file) => save({ attachments: [...attachments, file] })}
        />
      </div>
    </PanelFormRow>
  );
};

/** The description leads the tab, about four lines of it, saved when the member leaves it. */
export const TicketDescription = ({ ticket }: { ticket: Ticket }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditTicket(ticket.id);

  return (
    <div className="border-b px-4 py-1 empty:hidden">
      <PanelDescriptionField
        label={t('description', 'Description')}
        scope={`frontline-ticket.${ticket.id}.description`}
        value={ticket.description}
        readonly={!ticket.canEdit}
        onSave={(description) => description !== ticket.description && edit({ description })}
      />
    </div>
  );
};

/** The ticket's files; nothing for a member who can't add one while it has none. */
export const TicketFiles = ({ ticket }: { ticket: Ticket }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditTicket(ticket.id);
  const { attachments, canEdit } = ticket;

  if (attachments.length === 0 && !canEdit) return null;

  return (
    <PanelSection title={t('files', 'Files')}>
      <div className="flex min-w-0 flex-col gap-2">
        <FileList
          files={attachments}
          onRemove={
            canEdit
              ? (file) => edit({ attachments: attachments.filter((row) => row !== file) })
              : undefined
          }
        />
        {canEdit && (
          <FilePicker
            label={t('attach-file', 'Attach a file')}
            onUploaded={(file) => edit({ attachments: [...attachments, file] })}
          />
        )}
      </div>
    </PanelSection>
  );
};

/** When work on the ticket starts and is due, each cleared from its calendar. */
const PlanRows = ({ ticket }: { ticket: Ticket }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditTicket(ticket.id);
  const start = isoDayOf(ticket.startDate);
  const target = isoDayOf(ticket.targetDate);

  return (
    <>
      <PanelField icon={IconCalendarX} label={t('target-date', 'Target date')}>
        <DateField
          aria-label={t('target-date', 'Target date')}
          variant="field"
          value={target}
          min={start ?? undefined}
          onSave={(day) => edit({ targetDate: fromIsoDay(day) })}
          placeholder={t('set-date', 'Set a date')}
        />
      </PanelField>
      <PanelField icon={IconCalendarBolt} label={t('start-date', 'Start date')} empty={!start}>
        <DateField
          aria-label={t('start-date', 'Start date')}
          variant="field"
          value={start}
          max={target ?? undefined}
          onSave={(day) => edit({ startDate: fromIsoDay(day) })}
          placeholder={t('set-date', 'Set a date')}
        />
      </PanelField>
    </>
  );
};

/**
 * How urgent it is, who works on it and by when. In a pipeline that shows its tickets publicly, a
 * switch shows this one, as a customer's waits for.
 */
export const TicketWork = ({ ticket }: { ticket: Ticket }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditTicket(ticket.id);
  const pipeline = useChoices().pipelines.find((row) => row.id === ticket.pipelineId);

  return (
    <PanelSection title={t('general', 'General')}>
      <PanelField icon={IconAlertSquareRounded} label={t('priority', 'Priority')}>
        <PrioritySelect
          disabled={!ticket.canEdit}
          value={ticket.priority}
          onChange={(priority) => edit({ priority })}
          label={t('priority', 'Priority')}
          variant="field"
        />
      </PanelField>
      <PanelField icon={IconUser} label={t('assignee', 'Assignee')} cell={false}>
        <MembersField
          label={t('assignee', 'Assignee')}
          value={ticket.assigneeId ? [ticket.assigneeId] : []}
          onValueChange={([assigneeId]) => edit({ assigneeId: assigneeId ?? null })}
          noneLabel={t('no-assignee', 'No assignee')}
          readOnly={!ticket.canEdit}
          single
        />
      </PanelField>
      <PanelField
        icon={IconUsers}
        label={t('also-assigned', 'Also assigned')}
        cell={false}
        empty={ticket.assignedMemberIds.length === 0}
      >
        <MembersField
          label={t('also-assigned', 'Also assigned')}
          value={ticket.assignedMemberIds}
          onValueChange={(assignedMemberIds) => edit({ assignedMemberIds })}
          readOnly={!ticket.canEdit}
        />
      </PanelField>
      <ReadOnly when={!ticket.canEdit}>
        <PlanRows ticket={ticket} />
        {pipeline?.publicTickets && (
          <SwitchRow
            icon={IconWorld}
            label={t('ticket-public', 'Show publicly')}
            checked={ticket.isPublic}
            onCheckedChange={(isPublic) => edit({ isPublic })}
          />
        )}
      </ReadOnly>
    </PanelSection>
  );
};

/** When the pipeline's SLA is due on this ticket, or when each clock stopped; nothing without one. */
export const TicketSla = ({ ticket }: { ticket: Ticket }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  const when = (due: Date, done: Date | null) =>
    done
      ? t('sla-stopped-at', 'Stopped {{at}}', { at: format.dateTime(done) })
      : t('sla-due-at', 'Due {{at}}', { at: format.dateTime(due) });

  if (!ticket.firstResponseDueAt && !ticket.resolutionDueAt) return null;

  return (
    <PanelSection title={t('sla', 'SLA')}>
      {ticket.firstResponseDueAt && (
        <InfoRow icon={IconAlarm} label={t('first-response', 'First response')}>
          {when(ticket.firstResponseDueAt, ticket.firstRespondedAt)}
        </InfoRow>
      )}
      {ticket.resolutionDueAt && (
        <InfoRow icon={IconClockCheck} label={t('resolution', 'Resolution')}>
          {when(ticket.resolutionDueAt, ticket.resolvedAt)}
        </InfoRow>
      )}
    </PanelSection>
  );
};

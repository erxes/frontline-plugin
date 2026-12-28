import type { PluginManifest } from '@erxes/core-contract';
import {
  COMMENT_RECEIVED,
  CONVERSATION_EVENTS,
  FORM_EVENTS,
  MESSAGE_RECEIVED,
  MESSAGE_RECEIVED_EVENT,
  TICKET_EVENTS,
} from '#/core.ts';
import {
  INTEGRATION_RECORDS,
  type IntegrationRecord,
} from '#/modules/integrations/automationRecords.ts';

type Events = NonNullable<PluginManifest['events']>;

export type Field = NonNullable<Events[number]['fields']>[number];

export const text = (key: string, label: string): Field => ({ key, label, type: 'text' });
export const member = (key: string, label: string): Field => ({ key, label, type: 'member' });

const pipeline = (key: string, label: string): Field => ({
  key,
  label,
  type: 'text',
  recordType: 'pipeline',
});

const status = (key: string, label: string): Field => ({
  key,
  label,
  type: 'text',
  recordType: 'ticket_status',
});

const connection = (recordType: IntegrationRecord): Field => ({
  key: 'integrationId',
  label: INTEGRATION_RECORDS[recordType].label,
  type: 'text',
  recordType,
});

const message = (recordType: IntegrationRecord): Field[] => [
  connection(recordType),
  text('content', 'Message'),
  text('conversationId', 'Conversation ID'),
  text('messageId', 'Message ID'),
];

const BUTTON: Field[] = [text('payload', 'Button payload')];
const COMMENT: Field[] = [text('postId', 'Post ID'), text('commentId', 'Comment ID')];

const TICKET_SLA: Field[] = [
  text('clock', 'SLA clock'),
  { key: 'cycle', label: 'SLA cycle started at', type: 'date' },
  { key: 'dueAt', label: 'Due at', type: 'date' },
];

const REPLY_CLOCK: Field[] = [
  text('conversationId', 'Conversation ID'),
  text('channelId', 'Channel ID'),
  member('assigneeId', 'Assignee'),
  { key: 'waitingSince', label: 'Waiting since', type: 'date' },
  { key: 'dueAt', label: 'Due at', type: 'date' },
];

const ticketEvents: Events = [
  {
    type: TICKET_EVENTS.created.type,
    label: TICKET_EVENTS.created.label,
    record: 'Ticket',
    fields: [
      text('number', 'Ticket number'),
      text('name', 'Ticket name'),
      { key: 'priority', label: 'Priority', type: 'number' },
      member('assigneeId', 'Assignee'),
      pipeline('pipelineId', 'Pipeline'),
      status('statusId', 'Status'),
      text('customerId', 'Customer ID'),
      text('companyId', 'Company ID'),
    ],
  },
  {
    type: TICKET_EVENTS.moved.type,
    label: 'Ticket status changed',
    record: 'Ticket',
    fields: [
      pipeline('fromPipelineId', 'From pipeline'),
      pipeline('toPipelineId', 'To pipeline'),
      status('fromStatusId', 'From status'),
      status('toStatusId', 'To status'),
      text('fromNumber', 'Old ticket number'),
      text('toNumber', 'Ticket number'),
    ],
  },
  {
    type: TICKET_EVENTS.assigned.type,
    label: TICKET_EVENTS.assigned.label,
    record: 'Ticket',
    fields: [
      member('fromAssigneeId', 'Previous assignee'),
      member('toAssigneeId', 'Assignee'),
      { key: 'fromAssignedMemberIds', label: 'Previous members', type: 'list' },
      { key: 'toAssignedMemberIds', label: 'Members', type: 'list' },
    ],
  },
  {
    type: TICKET_EVENTS.fieldsChanged.type,
    label: TICKET_EVENTS.fieldsChanged.label,
    record: 'Ticket',
    fields: [{ key: 'fields', label: 'Changed fields', type: 'list' }],
  },
  {
    type: TICKET_EVENTS.slaWarning.type,
    label: TICKET_EVENTS.slaWarning.label,
    record: 'Ticket',
    fields: TICKET_SLA,
  },
  {
    type: TICKET_EVENTS.slaBreached.type,
    label: TICKET_EVENTS.slaBreached.label,
    record: 'Ticket',
    fields: TICKET_SLA,
  },
];

const conversationEvents: Events = [
  {
    type: CONVERSATION_EVENTS.started.type,
    label: CONVERSATION_EVENTS.started.label,
    subject: 'customer',
    fields: [connection('integration')],
  },
  {
    type: CONVERSATION_EVENTS.assigned.type,
    label: CONVERSATION_EVENTS.assigned.label,
    subject: 'customer',
    fields: [
      member('from', 'Previous assignee'),
      member('to', 'Assignee'),
      text('reason', 'Assigned by (member, automation, auto or unanswered)'),
    ],
  },
  {
    type: CONVERSATION_EVENTS.statusChanged.type,
    label: CONVERSATION_EVENTS.statusChanged.label,
    subject: 'customer',
    fields: [text('from', 'Previous status'), text('to', 'Status')],
  },
  ...[CONVERSATION_EVENTS.replyDueSoon, CONVERSATION_EVENTS.replyOverdue].map((event) => ({
    ...event,
    subject: 'customer' as const,
    fields: REPLY_CLOCK,
  })),
  {
    ...MESSAGE_RECEIVED_EVENT,
    fields: [
      ...message('integration'),
      text('customerId', 'Customer ID'),
      text('kind', 'Integration kind'),
      text('operator', 'Answered by (bot or person)'),
    ],
  },
  ...[
    { ...MESSAGE_RECEIVED.telegram, fields: message('telegram_bot') },
    { ...MESSAGE_RECEIVED.discord, fields: message('discord_bot') },
    { ...MESSAGE_RECEIVED.mail, fields: [...message('mailbox'), text('subject', 'Subject')] },
    { ...MESSAGE_RECEIVED.facebook, fields: [...message('facebook_page'), ...BUTTON] },
    { ...MESSAGE_RECEIVED.instagram, fields: [...message('instagram_account'), ...BUTTON] },
    { ...MESSAGE_RECEIVED.messenger, fields: message('messenger') },
    { ...COMMENT_RECEIVED.facebook, fields: [...message('facebook_page'), ...COMMENT] },
    { ...COMMENT_RECEIVED.instagram, fields: [...message('instagram_account'), ...COMMENT] },
  ].map((event) => ({ ...event, subject: 'customer' as const })),
];

export const AUTOMATION_EVENTS: Events = [
  ...ticketEvents,
  {
    type: FORM_EVENTS.submitted.type,
    label: FORM_EVENTS.submitted.label,
    description: 'A visitor sent a form; the customer is who sent it',
    subject: 'customer',
    fields: [
      { key: 'formId', label: 'Form ID', type: 'text' },
      { key: 'submissionId', label: 'Submission ID', type: 'text' },
      { key: 'referenceType', label: 'Answered about (record type)', type: 'text' },
      { key: 'referenceId', label: 'Answered about (record ID)', type: 'text' },
    ],
  },
  ...conversationEvents,
];

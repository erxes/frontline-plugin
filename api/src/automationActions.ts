import type { PluginManifest } from '@erxes/core-contract';
import { type Field, member, text } from '#/automationContract.ts';
import {
  FORM_ACTIONS,
  FORM_LINK_DAYS,
  INBOX_ACTIONS,
  META_ACTIONS,
  SEND_ACTIONS,
  TICKET_ACTIONS,
} from '#/core.ts';
import { TICKET_PRIORITIES } from '#/db/tickets.ts';
import { COMMENT_TO_DM, GET_POST, MESSAGE, META_REPLY, PRIVATE_REPLY } from '#/sendFields.ts';

type Actions = NonNullable<PluginManifest['actions']>;

const SENT: Field[] = [
  text('messageId', 'Sent message ID'),
  text('conversationId', 'Conversation ID'),
  text('content', 'Sent message'),
];

const PRIVATELY_SENT: Field[] = [
  { key: 'sent', label: 'Sent', type: 'boolean' },
  { key: 'alreadySent', label: 'Already sent', type: 'boolean' },
  text('code', 'Why it was not sent'),
  { key: 'metaCode', label: 'Meta error code', type: 'number' },
  text('error', 'Error'),
  text('metaMessageId', 'Meta message ID'),
  text('recipientId', 'Recipient ID'),
  text('conversationId', 'Conversation ID'),
  text('messageId', 'Sent message ID'),
];

const POST: Field[] = [
  text('id', 'Post ID'),
  text('content', 'Post text'),
  text('permalink', 'Post link'),
  text('imageUrl', 'Picture link'),
  { key: 'createdAt', label: 'Posted at', type: 'date' },
];

const PRIORITY_OPTIONS = Object.entries(TICKET_PRIORITIES).map(([label, value]) => ({
  value: String(value),
  label: label.charAt(0).toUpperCase() + label.slice(1),
}));

export const AUTOMATION_ACTIONS: Actions = [
  {
    type: INBOX_ACTIONS.reply,
    label: 'Reply in the conversation',
    description: 'The bot answers the customer, unless a person has taken the conversation over',
    subject: 'customer',
    fields: [{ key: 'content', label: 'Message', type: 'longtext', required: true }],
    outputs: [{ key: 'sent', label: 'Sent', type: 'boolean' }],
  },
  {
    type: INBOX_ACTIONS.handOff,
    label: 'Hand off to a person',
    description: 'Stops automated replies and can assign a member',
    subject: 'customer',
    fields: [{ key: 'assigneeIds', label: 'Assign to', type: 'members', required: false }],
    outputs: [text('operator', 'Answered by'), member('assigneeId', 'Assignee')],
  },
  {
    type: TICKET_ACTIONS.create,
    label: 'Create ticket',
    description:
      "A ticket in the pipeline, for the run's customer and the conversation it started on",
    fields: [
      {
        key: 'pipelineId',
        label: 'Pipeline',
        type: 'plugin_record',
        recordType: 'pipeline',
        required: true,
      },
      {
        key: 'statusId',
        label: 'Status',
        type: 'plugin_record',
        recordType: 'ticket_status',
        dependsOn: 'pipelineId',
        required: false,
        description: "Empty: the pipeline's first status",
      },
      { key: 'name', label: 'Ticket name', type: 'text', required: true },
      { key: 'description', label: 'Description', type: 'longtext', required: false },
      {
        key: 'priority',
        label: 'Priority',
        type: 'select',
        options: PRIORITY_OPTIONS,
        required: false,
      },
      {
        key: 'assigneeIds',
        label: 'Assign to',
        type: 'members',
        required: false,
        description: 'The first is the assignee; the others work on it too',
      },
      { key: 'startDate', label: 'Start date', type: 'date', required: false },
      { key: 'targetDate', label: 'Target date', type: 'date', required: false },
      {
        key: 'tagIds',
        label: 'Tags',
        type: 'plugin_record',
        recordType: 'ticket_tag',
        multiple: true,
        required: false,
      },
      {
        key: 'attachFiles',
        label: "Attach the message's files",
        type: 'boolean',
        required: false,
      },
    ],
    outputs: [text('ticketId', 'Ticket ID'), text('number', 'Ticket number')],
  },
  {
    type: FORM_ACTIONS.createLink,
    label: 'Create form link',
    description:
      "A personal link to a form: its answer is saved as the run's customer's, about the record the run started on, once",
    fields: [
      { key: 'formId', label: 'Form', type: 'plugin_record', recordType: 'form', required: true },
      {
        key: 'expiresInDays',
        label: 'Expires after (days)',
        type: 'number',
        required: false,
        placeholder: String(FORM_LINK_DAYS.default),
      },
    ],
    outputs: [
      { key: 'url', label: 'Form link', type: 'text' },
      { key: 'expiresAt', label: 'Link expires at', type: 'date' },
      { key: 'linkId', label: 'Link ID', type: 'text' },
      { key: 'formId', label: 'Form ID', type: 'text' },
    ],
  },
  ...Object.entries(SEND_ACTIONS).map(([kind, action]) => ({
    ...action,
    subject: 'customer' as const,
    fields: kind === 'facebook' || kind === 'instagram' ? META_REPLY : MESSAGE,
    outputs: SENT,
  })),
  ...Object.values(META_ACTIONS).flatMap(({ privateReply, getPost, commentToDm }) => [
    {
      ...commentToDm,
      subject: 'customer' as const,
      fields: COMMENT_TO_DM,
      outputs: [
        { key: 'matched', label: 'Matched comment', type: 'boolean' as const },
        ...PRIVATELY_SENT,
      ],
    },
    {
      ...privateReply,
      subject: 'customer' as const,
      fields: PRIVATE_REPLY,
      outputs: PRIVATELY_SENT,
    },
    { ...getPost, subject: 'customer' as const, fields: GET_POST, outputs: POST },
  ]),
];

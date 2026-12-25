import type { PluginManifest } from '@erxes/core-contract';
import { ASSISTANT_SKILLS } from '#/assistant.ts';
import { config } from '#/config.ts';
import {
  AGENT_EVENTS,
  CHANNEL_EVENTS,
  CHANNEL_TIMELINE,
  CONVERSATION_EVENTS,
  CONVERSATION_TIMELINE,
  CUSTOMER_AGENT,
  FORM_EVENTS,
  FORM_TIMELINE,
  INBOX_NOTIFICATIONS,
  INTEGRATION_BROKEN,
  JOBS,
  OWN_AGENT_EVENTS,
  SURVEY_EVENTS,
  SURVEY_TIMELINE,
  TICKET_EVENTS,
  TICKET_TIMELINE,
} from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { AUTOMATION_ACTIONS, AUTOMATION_EVENTS } from '#/automationContract.ts';
import { OBJECTS } from '#/fields.ts';
import { DELETE_EVENTS } from '#/modules/contacts/deletes.ts';
import { MERGE_EVENTS } from '#/modules/contacts/merges.ts';
import { MANIFEST_INTEGRATIONS } from '#/modules/integrations/catalog.ts';
import { CONNECTION_CHANGED } from '#/modules/integrations/providers/metaConnect.ts';
import { FACEBOOK } from '#/modules/integrations/providers/metaConnection.ts';
import { TRANSFERS } from '#/modules/transfer/routes.ts';
import { RELATIONS } from '#/relations.ts';

/** What a ticket's people hear about, each sent with the event it names (`notify`). */
const TICKET_NOTICES = [
  { event: TICKET_EVENTS.assigned, label: 'A ticket is assigned to you' },
  { event: TICKET_EVENTS.moved, label: 'A ticket you follow moves' },
  { event: TICKET_EVENTS.fieldsChanged, label: 'A ticket you follow changes' },
  { event: TICKET_EVENTS.slaWarning, label: "Your ticket's SLA is running out" },
  { event: TICKET_EVENTS.slaBreached, label: "Your ticket's SLA is missed" },
];

const activityTypes = (events: Record<string, { type: string; label: string }>, icon: string) =>
  Object.values(events).map(({ type, label }) => ({ type, label, icon }));

/**
 * Where the desktop app waits for its sign-in code. Core sends codes only to an address listed
 * here, exactly, so the app listens on this one port of the member's own computer.
 */
const DESKTOP_REDIRECT = 'http://127.0.0.1:47823/callback';

/**
 * What the plugin adds to core, sent on every start. Everything it names
 * starts with `frontline.`. A new scope waits for the owner's approval.
 */
export const manifest = {
  title: 'Frontline',
  description: 'Inbox, channels, tickets and customer messaging for erxes',
  // Core shows these words in the member's language, such as the titles `notifyMembers` sends.
  translations: {
    mn: {
      'You were mentioned in a conversation': 'Таныг харилцан ярианд дурдлаа',
      'A conversation was assigned to you': 'Танд харилцан яриа хуваарилагдлаа',
      'Conversations were assigned to you': 'Танд харилцан ярианууд хуваарилагдлаа',
      'An integration stopped working': 'Интеграц ажиллахаа болилоо',
      'Customer agent': 'Харилцагчийн агент',
      'Answers customers in your channels, and hands the rest to a person':
        'Сувгуудад харилцагчдад хариулж, үлдсэнийг хүнд шилжүүлнэ',
      'An AI agent asks for your approval': 'AI агент таны зөвшөөрлийг хүсэж байна',
      'A reply is due soon': 'Хариулах хугацаа дуусах гэж байна',
      'A reply is overdue': 'Хариулах хугацаа хэтэрлээ',
    },
  },
  version: config.version,
  ui: { remote: 'frontline_ui', entry: config.uiEntryUrl },
  // `server.ts` serves the procedures as REST at /api/v1 and their document here.
  api: {
    url: `${config.publicUrl}/api`,
    docs: [
      { audience: 'member', path: '/openapi/member.json' },
      { audience: 'portal', path: '/openapi/portal.json' },
    ],
  },
  // "Sign in with erxes" for the desktop app, which then asks `/desktop` where this API is.
  oauth: { redirectUris: [DESKTOP_REDIRECT] },
  publicPaths: ['/desktop'],
  // Form senders, messenger visitors and provider senders become core customers; members hear
  // of assignments; a messenger shows its team's names and pictures; call recordings and
  // visitors' uploads are core files, which visitors read back through the plugin. Tickets'
  // branches and departments are core's units: frontline brings its own teams in once and keeps
  // a copy for ticket visibility.
  scopes: [
    'customers:read',
    'customers:write',
    'notifications:write',
    'users:read',
    'files:read',
    'files:write',
    // The customers of a portal file tickets in the pipelines it is on (`modules/pipelines/portals.ts`).
    'portals:write',
    'units:read',
    'units:write',
    // Records brought from an old system get their old timeline lines (`modules/imports/origin.ts`).
    'activities:write',
    // Customer agents run on core's agent engine (`modules/agents`).
    'agents:run',
  ],
  // Core shows these words in the member's language.
  agents: [
    {
      key: CUSTOMER_AGENT,
      name: 'Customer agent',
      summary: 'Answers customers in your channels, and hands the rest to a person',
    },
  ],
  // Facebook pages and Instagram accounts connect through the organisation's Facebook connection
  // in core, which the owner approves like a scope (`providers/metaConnect.ts`).
  connections: [
    {
      integration: FACEBOOK,
      reason:
        'Connect your Facebook pages and Instagram accounts to channels, and answer their messages and comments in the inbox',
    },
  ],
  // Any change to a unit refreshes the copy (`modules/teams/sync.ts`); a merge moves the merged
  // contacts' rows to the kept one (`modules/contacts/merges.ts`); a deleted customer's addresses
  // are forgotten (`modules/contacts/deletes.ts`); a Facebook connection removed or turned off
  // stops its pages (`providers/metaConnect.ts`); a messenger's core agent answers through core's
  // agent events, and so do frontline's own (`modules/inbox/agent.ts`).
  subscriptions: [
    'core.unit.*',
    ...MERGE_EVENTS,
    ...DELETE_EVENTS,
    CONNECTION_CHANGED,
    ...Object.values(AGENT_EVENTS),
    ...Object.values(OWN_AGENT_EVENTS),
  ],
  // Conversations, tickets and form submissions in core's customer filter (`relations.ts`).
  relations: RELATIONS,
  // Tickets and conversations take Data Extensions fields (`fields.ts`).
  objects: OBJECTS,
  permissions: [
    {
      action: PERMISSIONS.channelView,
      label: 'Use the channels you belong to',
      description:
        'Their tickets, forms, surveys and settings. Their inbox needs the inbox permission.',
      group: 'Frontline',
    },
    {
      action: PERMISSIONS.channelManage,
      label: 'Create channels and manage every channel',
      description:
        "Every channel's tickets, pipelines, reply templates, integrations and reports. The inbox, forms and surveys still list only the member's own channels.",
      group: 'Frontline',
    },
    {
      action: PERMISSIONS.kbView,
      label: 'Read the knowledge base',
      group: 'Knowledge base',
    },
    {
      action: PERMISSIONS.kbTopicManage,
      label: 'Manage knowledge base topics',
      group: 'Knowledge base',
    },
    {
      action: PERMISSIONS.kbCategoryManage,
      label: 'Manage knowledge base categories',
      group: 'Knowledge base',
    },
    {
      action: PERMISSIONS.kbArticleManage,
      label: 'Manage knowledge base articles',
      group: 'Knowledge base',
    },
    {
      action: PERMISSIONS.settingsManage,
      label: 'Manage tags and ticket properties',
      group: 'Frontline',
    },
    { action: PERMISSIONS.helpCenterView, label: 'See help centers', group: 'Help center' },
    {
      action: PERMISSIONS.helpCenterManage,
      label: 'Manage help centers and their domains',
      group: 'Help center',
    },
    {
      action: PERMISSIONS.inboxView,
      label: "Answer the conversations of the channels you're in",
      description: "Each channel's own inbox. The main inbox needs its own permission.",
      group: 'Inbox',
    },
    {
      action: PERMISSIONS.inboxAll,
      label: 'Use the main inbox across all your channels',
      description:
        "The top Inbox, its work queues and integration filters. It needs the channels' inbox permission too.",
      group: 'Inbox',
    },
    {
      action: PERMISSIONS.agentApprove,
      label: 'Approve what AI agents ask to do',
      description:
        "Say yes or no when a customer agent asks before it acts, such as a refund over its limit, in the channels you're in.",
      group: 'Inbox',
    },
    {
      action: PERMISSIONS.surveySend,
      label: 'Send surveys into conversations',
      group: 'Inbox',
    },
    {
      action: PERMISSIONS.conversationEditFields,
      label: "Change conversations' custom fields",
      group: 'Inbox',
    },
    {
      action: PERMISSIONS.conversationImport,
      label: 'Import conversation history from an old inbox',
      group: 'Inbox',
    },
    {
      action: PERMISSIONS.integrationView,
      label: 'See connected pages, bots and mailboxes',
      group: 'Integrations',
    },
    {
      action: PERMISSIONS.integrationManage,
      label: 'Connect and remove pages, bots and mailboxes',
      group: 'Integrations',
    },
    { action: PERMISSIONS.callView, label: 'See calls and call queues', group: 'Calls' },
    {
      action: PERMISSIONS.recordsExport,
      label: 'Export the tickets and form submissions of your channels',
      group: 'Frontline',
    },
    {
      action: PERMISSIONS.recordsImport,
      label: 'Import tickets and form submissions into your channels',
      group: 'Frontline',
    },
  ],
  // Tiles in core's Settings › Integrations, where an organisation connects its accounts once for
  // every channel; the UI config's `integrations` give their icon and tabs.
  integrations: MANIFEST_INTEGRATIONS,
  // Tickets and form submissions in core's Import & export (`modules/transfer`).
  transfer: TRANSFERS,
  // What an owner adds to a role in one step, as the old plugin's default roles did.
  permissionSets: [
    {
      key: 'admin',
      label: 'Frontline admin',
      description: 'Every Frontline permission but importing conversations, which owners do',
      permissions: Object.values(PERMISSIONS).filter(
        (action) => action !== PERMISSIONS.conversationImport,
      ),
    },
    {
      key: 'user',
      label: 'Frontline user',
      description: "The inbox and tickets of the member's channels, and the knowledge base",
      permissions: [
        PERMISSIONS.channelView,
        PERMISSIONS.inboxView,
        PERMISSIONS.inboxAll,
        PERMISSIONS.surveySend,
        PERMISSIONS.conversationEditFields,
        PERMISSIONS.kbView,
        PERMISSIONS.helpCenterView,
      ],
    },
    {
      key: 'viewer',
      label: 'Frontline viewer',
      description: 'Reads the knowledge base and help centers',
      permissions: [PERMISSIONS.kbView, PERMISSIONS.helpCenterView],
    },
  ],
  notificationKinds: [
    ...TICKET_NOTICES.map(({ event, label }) => ({ kind: event.type, label })),
    { kind: CHANNEL_EVENTS.membersAdded.type, label: 'You are added to a channel' },
    { kind: INBOX_NOTIFICATIONS.assigned, label: 'A conversation is assigned to you' },
    { kind: INBOX_NOTIFICATIONS.mentioned, label: 'You are mentioned in a conversation' },
    { kind: INBOX_NOTIFICATIONS.approval, label: 'An AI agent asks before it acts' },
    { kind: CONVERSATION_EVENTS.replyDueSoon.type, label: 'A reply you owe is due soon' },
    {
      kind: CONVERSATION_EVENTS.replyOverdue.type,
      label: 'A reply you owe, or one in a channel you admin, is overdue',
    },
    { kind: INTEGRATION_BROKEN, label: 'A page, bot or mailbox you connected stopped working' },
  ],
  jobs: Object.values(JOBS),
  events: AUTOMATION_EVENTS,
  timelines: [
    // Core asks `/timelines/access` whether the member sees each record (`modules/timelines.ts`).
    {
      type: TICKET_TIMELINE,
      label: 'Ticket',
      permission: PERMISSIONS.channelView,
      recordAccess: true,
    },
    { type: FORM_TIMELINE, label: 'Form', permission: PERMISSIONS.channelView, recordAccess: true },
    {
      type: SURVEY_TIMELINE,
      label: 'Survey',
      permission: PERMISSIONS.channelView,
      recordAccess: true,
    },
    {
      type: CHANNEL_TIMELINE,
      label: 'Channel',
      permission: PERMISSIONS.channelView,
      recordAccess: true,
    },
    {
      type: CONVERSATION_TIMELINE,
      label: 'Conversation',
      permission: PERMISSIONS.inboxView,
      recordAccess: true,
    },
  ],
  activityTypes: [
    ...activityTypes(TICKET_EVENTS, 'IconTicket'),
    ...activityTypes(FORM_EVENTS, 'IconFileText'),
    ...activityTypes(SURVEY_EVENTS, 'IconChecklist'),
    ...activityTypes(CHANNEL_EVENTS, 'IconCircles'),
    ...activityTypes(CONVERSATION_EVENTS, 'IconMessage'),
  ],
  actions: AUTOMATION_ACTIONS,
  assistant: { skills: ASSISTANT_SKILLS },
} satisfies PluginManifest;

import { ORPCError } from '@orpc/server';
import { createCoreClient } from '@erxes/plugin-sdk';
import { config, PLUGIN } from '#/config.ts';

/**
 * Whether core answered a call with a refusal of the request itself (a 4xx other than its token's
 * 401): the same call fails the same way again, where a 5xx or no answer may pass later.
 */
export const refusedByCore = (error: unknown) =>
  error instanceof ORPCError && error.status >= 400 && error.status < 500 && error.status !== 401;

const coreWithin = (ms: number) =>
  createCoreClient({
    coreUrl: config.coreUrl,
    plugin: PLUGIN,
    clientSecret: config.pluginSecret,
    fetch: (input, init) =>
      fetch(input, {
        ...init,
        signal: AbortSignal.any([AbortSignal.timeout(ms), ...(init?.signal ? [init.signal] : [])]),
      }),
  });

/**
 * Core, called as this plugin: `core.forOrg(orgId).customers.get({ id })`.
 * Tokens last 15 minutes and carry the scopes the organisation granted.
 * Call core from the API only, outside request transactions. A call core doesn't answer in
 * `config.outboundMs` fails.
 */
export const core = coreWithin(config.outboundMs);

/** Core, for a call that waits on an agent's whole answer (`agents.pluginAsk`). */
export const patientCore = coreWithin(config.agentMs);

/** `ids`, each once, in lists of 100: core lists at most 100 at a time. */
export const chunks = (ids: Iterable<string>) => {
  const unique = [...new Set(ids)];

  return Array.from({ length: Math.ceil(unique.length / 100) }, (_, at) =>
    unique.slice(at * 100, at * 100 + 100),
  );
};

/** The conversation's record type in core: its Activity tab's events and its custom fields. */
export const CONVERSATION_TIMELINE = 'frontline.conversation';

/** What happens to a conversation, published in the change's transaction. */
export const CONVERSATION_EVENTS = {
  started: { type: 'frontline.conversation.started', label: 'Conversation started' },
  assigned: { type: 'frontline.conversation.assigned', label: 'Conversation assigned' },
  statusChanged: { type: 'frontline.conversation.status_changed', label: 'Conversation status' },
  replyDueSoon: { type: 'frontline.conversation.reply_due_soon', label: 'Reply due soon' },
  replyOverdue: { type: 'frontline.conversation.reply_overdue', label: 'Reply overdue' },
} as const;

/**
 * A customer's message through any integration, published for automations with no subject or
 * record, so it makes no timeline entry: every message on the Activity tab would bury the rest.
 */
export const MESSAGE_RECEIVED_EVENT = {
  type: 'frontline.conversation.message_received',
  label: 'Customer sent a message',
} as const;

/** What automations can do in a conversation (`modules/inbox/automations.ts`). */
export const INBOX_ACTIONS = {
  reply: 'frontline.conversation.reply',
  handOff: 'frontline.conversation.hand_off',
} as const;

/** How often core tries a reply before the inbox marks it failed. */
export const SEND_ATTEMPTS = 5;

/** What the inbox tells members about, through core's notifications. */
export const INBOX_NOTIFICATIONS = {
  assigned: 'frontline.conversation.assigned',
  mentioned: 'frontline.conversation.mentioned',
} as const;

/** What a provider's new message publishes, so an automation can start from it. */
export const MESSAGE_RECEIVED = {
  telegram: {
    type: 'frontline.telegram.message_received',
    label: 'Telegram Message',
    description: 'A connected bot received a Telegram message',
  },
  discord: {
    type: 'frontline.discord.message_received',
    label: 'Discord Message',
    description: 'A connected bot received a Discord message',
  },
  mail: {
    type: 'frontline.mail.received',
    label: 'Email Received',
    description: 'An email arrived in a connected mailbox',
  },
  facebook: { type: 'frontline.facebook.message_received', label: 'Facebook message received' },
  instagram: { type: 'frontline.instagram.message_received', label: 'Instagram message received' },
  messenger: {
    type: 'frontline.messenger.message_received',
    label: 'Messenger message received',
    description: 'A visitor wrote in a website messenger',
  },
} as const;

/** What a person's comment under a connected page's or account's post publishes. */
export const COMMENT_RECEIVED = {
  facebook: { type: 'frontline.facebook.comment_received', label: 'Facebook comment received' },
  instagram: { type: 'frontline.instagram.comment_received', label: 'Instagram comment received' },
} as const;

/**
 * Automation steps that reply to the run's customer through a provider: in the conversation the
 * trigger names, else in the customer's latest conversation of that kind.
 */
export const SEND_ACTIONS = {
  telegram: {
    type: 'frontline.telegram.send_message',
    label: 'Send Telegram Message',
    description: "Reply in the customer's Telegram chat as the bot",
  },
  discord: {
    type: 'frontline.discord.send_message',
    label: 'Send Discord Message',
    description: "Reply in the customer's Discord channel as the bot",
  },
  mail: {
    type: 'frontline.mail.send',
    label: 'Send Email',
    description: "Reply to the customer's email right away, from the mailbox it came to",
  },
  facebook: {
    type: 'frontline.facebook.reply',
    label: 'Reply on Facebook',
    description: 'Answers in the chat, or in the comment thread under a post, as the page',
  },
  instagram: {
    type: 'frontline.instagram.reply',
    label: 'Reply on Instagram',
    description: 'Answers in the chat, or in the comment thread under a post, as the account',
  },
  messenger: {
    type: 'frontline.messenger.send_message',
    label: 'Send Messenger Message',
    description: "Reply in the visitor's website messenger chat",
  },
} as const;

export const META_ACTIONS = {
  facebook: {
    commentToDm: {
      type: 'frontline.facebook.comment_to_dm',
      label: 'Send details privately on a Facebook comment',
      description:
        'Use with Facebook comment received. Match a phrase, send one Messenger message and hand replies to the team.',
    },
    privateReply: {
      type: 'frontline.facebook.private_reply',
      label: 'Send a private reply on Facebook',
      description: 'Answers a comment with one Messenger message, within 7 days',
    },
    getPost: {
      type: 'frontline.facebook.get_post',
      label: 'Get a Facebook post',
      description: 'Reads the post a comment is under',
    },
    publishPost: {
      type: 'frontline.facebook.publish_post',
      label: 'Publish a Facebook post',
      description:
        'Publishes a text, link, single-photo, or multi-photo post on a connected Facebook page',
    },
  },
  instagram: {
    commentToDm: {
      type: 'frontline.instagram.comment_to_dm',
      label: 'Send details privately on an Instagram comment',
      description:
        'Use with Instagram comment received. Match a phrase, send one direct message and hand replies to the team.',
    },
    privateReply: {
      type: 'frontline.instagram.private_reply',
      label: 'Send a private reply on Instagram',
      description: 'Answers a comment with one direct message, within 7 days',
    },
    getPost: {
      type: 'frontline.instagram.get_post',
      label: 'Get an Instagram post',
      description: 'Reads the post a comment is under',
    },
  },
} as const;

/**
 * What core sends back to the plugin about a message it gave a core agent
 * (`modules/inbox/agent.ts`): the answer, or why there is none, and that the agent gave the
 * conversation to a person.
 */
export const AGENT_EVENTS = {
  finished: 'core.agent.finished',
  failed: 'core.agent.failed',
  handedOff: 'core.agent.handed_off',
} as const;

/**
 * The kind of agent frontline runs on core's engine (the manifest's `agents`): one row of
 * `frontline_agents` is one of them, its `instance`.
 */
export const CUSTOMER_AGENT = 'customer';

/** What core sends back about a message one of frontline's own agents got, as `AGENT_EVENTS` does. */
export const OWN_AGENT_EVENTS = {
  finished: 'core.plugin_agent.finished',
  failed: 'core.plugin_agent.failed',
  handedOff: 'core.plugin_agent.handed_off',
} as const;

/** Tells whoever connected an account that the provider stopped accepting it. */
export const INTEGRATION_BROKEN = 'frontline.integration.broken';

/** The record type whose Activity tab in core shows a ticket's events. */
export const TICKET_TIMELINE = 'frontline.ticket';

/** What a ticket's timeline records, each published in the change's transaction. */
export const TICKET_EVENTS = {
  created: { type: 'frontline.ticket.created', label: 'Ticket created' },
  fieldsChanged: { type: 'frontline.ticket.fields_changed', label: 'Ticket changed' },
  moved: { type: 'frontline.ticket.moved', label: 'Ticket moved' },
  assigned: { type: 'frontline.ticket.assigned', label: 'Ticket assigned' },
  slaWarning: { type: 'frontline.ticket.sla_warning', label: 'Ticket SLA running out' },
  slaBreached: { type: 'frontline.ticket.sla_breached', label: 'Ticket SLA missed' },
} as const;

export const TICKET_ACTIONS = {
  create: 'frontline.ticket.create',
} as const;

/** The record type whose Activity tab shows a channel's events. */
export const CHANNEL_TIMELINE = 'frontline.channel';

/** What a channel's timeline records. The members added hear of it too. */
export const CHANNEL_EVENTS = {
  created: { type: 'frontline.channel.created', label: 'Channel created' },
  fieldsChanged: { type: 'frontline.channel.fields_changed', label: 'Channel changed' },
  membersAdded: { type: 'frontline.channel.members_added', label: 'Members added to a channel' },
  membersRemoved: {
    type: 'frontline.channel.members_removed',
    label: 'Members removed from a channel',
  },
  roleChanged: { type: 'frontline.channel.role_changed', label: "A channel member's role changed" },
} as const;

/** Core's audit log records a deleted channel with this action; it has no timeline left. */
export const CHANNEL_REMOVED = 'frontline.channel.removed';

/** Core's audit log records a deleted ticket with this action; it has no timeline left. */
export const TICKET_REMOVED = 'frontline.ticket.removed';

/**
 * Core POSTs each to `/api/jobs/<name>` (`jobs.ts`); a `cron` job runs once per organisation.
 * `retry`: attempts in all, the first wait and the longest, in seconds.
 */
export const JOBS = {
  /** Warns assignees before a ticket's SLA runs out, and when it has. */
  sla: { name: 'tickets.sla', cron: '*/5 * * * *' },
  /**
   * Keeps the channels' reply rules (`modules/inbox/replyCheck.ts`): warns before a reply is due
   * and once it is overdue, reassigns what an assignee left unanswered, and assigns waiting
   * conversations to available members.
   */
  replies: { name: 'inbox.replies', cron: '* * * * *' },
  /** Takes deleted conversations' entries off core's timelines (`modules/inbox/forget.ts`). */
  forget: {
    name: 'inbox.forget-conversations',
    retry: { attempts: 5, delay: 60, maxDelay: 1800 },
  },
  /** Gives the agent back the conversations whose customer waited too long on a person. */
  agentTakeBack: { name: 'inbox.agent-take-back', cron: '*/5 * * * *' },
  /**
   * Moves core's customer agents to frontline (`modules/agents/copy.ts`) on install, when the
   * owner approves `agents:run`.
   */
  agentMove: {
    name: 'agents.move',
    onInstall: true,
    retry: { attempts: 25, delay: 60, maxDelay: 21_600 },
  },
  /**
   * Asks a customer agent the next few cases of an eval run and grades the answers, then queues
   * itself for the rest (`modules/agents/evalRun.ts`).
   */
  agentEvalRun: { name: 'agents.eval-run', retry: { attempts: 5, delay: 30, maxDelay: 120 } },
  /** Sends a channel's away message to a customer who wrote while every member was away. */
  awayReply: { name: 'inbox.away-reply', retry: { attempts: 3, delay: 10, maxDelay: 60 } },
  /** Re-reads pending help center domains from Cloudflare until they are served. */
  domains: { name: 'helpcenter.domains', cron: '*/10 * * * *' },
  /** Publishes the knowledge base articles scheduled for now or earlier. */
  kbPublish: { name: 'knowledgebase.publish', cron: '* * * * *' },
  /** Hands a queued reply to its adapter (`modules/inbox/send.ts`). */
  send: {
    name: 'messages.send',
    retry: { attempts: SEND_ATTEMPTS, delay: 30, maxDelay: 3600 },
  },
  /** Reads connected mailboxes (UTC cron, as every `cron` here). */
  mailSync: {
    name: 'integrations.mail-sync',
    cron: '*/2 * * * *',
    retry: { attempts: 2, delay: 30, maxDelay: 60 },
  },
  /** Rechecks every connected account. */
  check: { name: 'integrations.check', cron: '17 3 * * *' },
  /**
   * Keeps a gateway open to Discord for each of the organisation's bots, on whichever replica
   * holds its lease (`providers/discordGateway.ts`); a replica that stops gives its bots up to
   * the next run.
   */
  discordGateway: { name: 'integrations.discord-gateway', cron: '* * * * *' },
  /** Copies a call's recording from the PBX to core's storage. */
  recording: { name: 'calls.recording', retry: { attempts: 5, delay: 60, maxDelay: 1800 } },
  /** Loads what a repaired account's webhook missed, as the provider keeps it. */
  history: { name: 'integrations.history', retry: { attempts: 5, delay: 60, maxDelay: 1800 } },
  /** Copies a Facebook or Instagram message's files from Meta's CDN to core's storage. */
  metaFiles: {
    name: 'integrations.meta-files',
    retry: { attempts: 5, delay: 60, maxDelay: 1800 },
  },
  /** Fills a linked customer's missing name and avatar from their provider. */
  customerPicture: {
    name: 'integrations.customer-picture',
    retry: { attempts: 5, delay: 60, maxDelay: 1800 },
  },
  /**
   * Brings the organisation's own teams to core once, then copies core's branches and
   * departments (`modules/teams/sync.ts`): on install, when the owner approves the units scopes,
   * and nightly in case an event was missed.
   */
  units: { name: 'teams.units-sync', cron: '41 2 * * *', onInstall: true },
} as const;

/** The record type whose Activity tab shows a form's events, and its submissions. */
export const FORM_TIMELINE = 'frontline.form';

export const FORM_EVENTS = {
  created: { type: 'frontline.form.created', label: 'Form created' },
  fieldsChanged: { type: 'frontline.form.fields_changed', label: 'Form changed' },
  /** About the customer who sent it, so it also starts automations. */
  submitted: { type: 'frontline.form.submitted', label: 'Form submitted' },
} as const;

/** What automations can do with forms (`modules/forms/links.ts`). */
export const FORM_ACTIONS = {
  createLink: 'frontline.form.create_link',
} as const;

/** How many days a form link lasts when the step leaves it out, and at most. */
export const FORM_LINK_DAYS = { default: 30, max: 365 } as const;

/** The record type whose Activity tab shows a survey's events. */
export const SURVEY_TIMELINE = 'frontline.survey';

export const SURVEY_EVENTS = {
  created: { type: 'frontline.survey.created', label: 'Survey created' },
  fieldsChanged: { type: 'frontline.survey.fields_changed', label: 'Survey changed' },
} as const;

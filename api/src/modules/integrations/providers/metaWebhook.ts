import { z } from 'zod';
import { config } from '#/config.ts';
import { COMMENT_RECEIVED } from '#/core.ts';
import type { StoredFile } from '#/db/table.ts';
import { logger } from '#/logger.ts';
import type {
  InboundMessage,
  InboundReaction,
  ProviderName,
  Routed,
  WebhookSource,
} from '../provider.ts';
import { signedWith } from '../secrets.ts';
import { COMMENT_THREAD } from '../threads.ts';
import { accountOf, metaKey } from '../store.ts';
import { knownVerifyToken, metaAppIdsOf, metaSecretsOf } from './metaConnection.ts';
import { copiesOf } from './metaFiles.ts';
import { keepAd } from './conversationAds.ts';
import { adContext, adOf, type Click, recordClicks } from './metaReferrals.ts';

/** The conversation of one person's comments on one post: `comment:<post id>:<their id>`. */
const commentThread = (postId: string, authorId: string) =>
  `${COMMENT_THREAD}${postId}:${authorId}`;

/** The post a comment thread hangs under, or null for a Messenger or Instagram chat. */
export const postOfThread = (threadId: string | null) =>
  threadId?.startsWith(COMMENT_THREAD) ? (threadId.split(':')[1] ?? null) : null;

const File = z.object({ url: z.string(), title: z.string(), sticker_id: z.number() }).partial();

/** One Messenger or Instagram messaging event, the parts the inbox reads. */
const Messaging = z.object({
  sender: z.object({ id: z.string() }),
  recipient: z.object({ id: z.string() }).optional(),
  timestamp: z.number(),
  referral: z.unknown().optional(),
  message: z
    .object({
      mid: z.string(),
      referral: z.unknown().optional(),
      text: z.string().optional(),
      is_echo: z.boolean().optional(),
      /** On an echo: the app that sent the page's message. */
      app_id: z.coerce.string().optional(),
      is_deleted: z.boolean().optional(),
      quick_reply: z.object({ payload: z.string() }).optional(),
      reply_to: z
        .object({ mid: z.string().optional(), story: z.object({ url: z.string() }).optional() })
        .optional(),
      attachments: z.array(z.object({ type: z.string(), payload: File.nullish() })).optional(),
    })
    .optional(),
  // A person put an emoji on a message, or took theirs back: one each on Messenger and Instagram.
  reaction: z
    .object({
      mid: z.string(),
      action: z.enum(['react', 'unreact']),
      emoji: z.string().optional(),
    })
    .optional(),
  // A tap on a bot's button, persistent menu item, ice breaker or Get Started.
  postback: z
    .object({
      title: z.string().optional(),
      payload: z.string().optional(),
      referral: z.unknown().optional(),
    })
    .optional(),
});

/** A new comment on a page's post (`feed`) or on an Instagram account's media (`comments`). */
const Change = z.discriminatedUnion('field', [
  z.object({
    field: z.literal('feed'),
    value: z.looseObject({
      item: z.string(),
      verb: z.string(),
      comment_id: z.string().optional(),
      post_id: z.string().optional(),
      parent_id: z.string().optional(),
      message: z.string().optional(),
      photo: z.string().optional(),
      video: z.string().optional(),
      from: z.object({ id: z.string(), name: z.string().optional() }).optional(),
    }),
  }),
  z.object({
    field: z.literal('comments'),
    value: z.object({
      id: z.string(),
      text: z.string().optional(),
      parent_id: z.string().optional(),
      from: z.object({ id: z.string(), username: z.string().optional() }),
      media: z.object({ id: z.string() }),
    }),
  }),
]);

const Delivery = z.object({
  object: z.enum(['page', 'instagram']),
  entry: z.array(
    z.object({
      id: z.string(),
      messaging: z.array(z.unknown()).optional(),
      changes: z.array(z.object({ field: z.string(), value: z.unknown() })).optional(),
    }),
  ),
});

/** Whether the account's apps signed the delivery: the install's, or its connection's. */
const signedFor = async (
  row: Parameters<typeof metaSecretsOf>[0],
  raw: string,
  signature: unknown,
) => (await metaSecretsOf(row)).some((secret) => signedWith(secret, raw, signature));

const filesOf = (attachments: z.infer<typeof Messaging>['message'] = { mid: '' }) =>
  (attachments.attachments ?? []).flatMap(({ type, payload }): StoredFile[] =>
    payload?.url ? [{ url: payload.url, name: payload.title ?? type, type }] : [],
  );

/**
 * A chat message or a tapped button; it publishes its provider's `MESSAGE_RECEIVED`. Typed
 * text and taps go to the integration's agent, a tap as its button's title.
 */
const fromMessaging = (event: z.infer<typeof Messaging>, ownApps: Set<string>) => {
  const { message, postback, sender } = event;
  const author = { externalId: sender.id };
  const base = { threadId: sender.id, author };

  if (postback?.title)
    return [
      {
        ...base,
        // Meta may name the tapped message, the same for every tap on it, so each tap is its moment.
        messageId: `postback:${sender.id}:${event.timestamp}`,
        text: postback.title,
        attachments: [],
        providerData: { payload: postback.payload ?? null },
        forAgent: true,
        tapped: postback.payload,
      },
    ];

  if (!message || message.is_deleted) return [];

  // An echo is the page's own message. Frontline keeps the replies it sends itself; one the team
  // wrote elsewhere, such as in Meta Business Suite, joins the customer's conversation as theirs.
  if (message.is_echo) {
    const customer = event.recipient?.id;

    if (!customer || (message.app_id !== undefined && ownApps.has(message.app_id))) return [];

    const attachments = filesOf(message);

    return [
      {
        threadId: customer,
        messageId: message.mid,
        author: { externalId: customer },
        text: message.text ?? '',
        attachments,
        kept: copiesOf(attachments),
        fromTeam: true,
      },
    ];
  }

  const story = message.reply_to?.story;

  const attachments = [
    ...(story ? [{ url: story.url, name: 'story', type: 'story' }] : []),
    ...filesOf(message),
  ];

  return [
    {
      ...base,
      messageId: message.mid,
      text: message.text ?? '',
      attachments,
      kept: copiesOf(attachments),
      providerData: message.quick_reply ? { payload: message.quick_reply.payload } : undefined,
      quotedId: message.reply_to?.mid,
      forAgent: Boolean(message.text?.trim()),
      tapped: message.quick_reply?.payload,
    },
  ];
};

/** A person's comment, in the thread of their comments on that post. The page's own are left out. */
const fromChange = (
  provider: ProviderName,
  accountId: string,
  change: z.infer<typeof Change>,
): InboundMessage[] => {
  const event = COMMENT_RECEIVED[provider === 'instagram' ? 'instagram' : 'facebook'].type;

  if (change.field === 'comments') {
    const { value } = change;

    if (value.from.id === accountId) return [];

    return [
      {
        threadId: commentThread(value.media.id, value.from.id),
        messageId: value.id,
        author: { externalId: value.from.id, name: value.from.username },
        text: value.text ?? '',
        attachments: [],
        providerData: { postId: value.media.id, commentId: value.id },
        event,
      },
    ];
  }

  const { value } = change;

  if (
    value.item !== 'comment' ||
    value.verb !== 'add' ||
    !value.comment_id ||
    !value.post_id ||
    !value.from ||
    value.from.id === accountId
  )
    return [];

  const media = value.photo ?? value.video;
  const attachments = media ? [{ url: media, name: value.photo ? 'photo' : 'video' }] : [];

  return [
    {
      threadId: commentThread(value.post_id, value.from.id),
      messageId: value.comment_id,
      author: { externalId: value.from.id, name: value.from.name },
      text: value.message ?? '',
      attachments,
      kept: copiesOf(attachments),
      providerData: { postId: value.post_id, commentId: value.comment_id },
      event,
    },
  ];
};

/** One event of an entry: a messaging event, or a change Meta posts for the account's feed. */
const MetaEvent = z.union([Messaging, z.object({ change: Change })]);

/** Each entry's account by its key, with its events: messages, and the changes frontline reads. */
const routesOf = (delivery: z.infer<typeof Delivery>): Routed[] => {
  const provider = delivery.object === 'page' ? 'facebook' : 'instagram';

  return delivery.entry.map((entry) => ({
    provider,
    key: metaKey(provider, entry.id),
    events: [
      ...(entry.messaging ?? []),
      ...(entry.changes ?? []).flatMap((change) =>
        Change.safeParse(change).success ? [{ change }] : [],
      ),
    ],
  }));
};

/**
 * Meta posts every page's and Instagram account's events to one address, signed with the app
 * secret, and names each account in its entries. A delivery the install's app didn't sign must
 * be signed by the app of a connected account it names; any other is refused whether or not its
 * pages are connected, so a forged one learns nothing of which are. Each account's own apps then
 * check it again. A change frontline doesn't read, such as a like, is left out.
 */
export const metaWebhook: WebhookSource = {
  confirm: async (query) =>
    query['hub.mode'] === 'subscribe' &&
    typeof query['hub.verify_token'] === 'string' &&
    typeof query['hub.challenge'] === 'string' &&
    knownVerifyToken(query['hub.verify_token'])
      ? query['hub.challenge']
      : null,
  route: async ({ raw, body, headers }) => {
    const signature = headers['x-hub-signature-256'];

    if (typeof signature !== 'string') return null;

    const install = config.meta.appSecret;

    if (install !== undefined && signedWith(install, raw, signature))
      return routesOf(Delivery.parse(body));

    const delivery = Delivery.safeParse(body);

    if (!delivery.success) return null;

    const routes = routesOf(delivery.data);
    const rows = await Promise.all(routes.map(async (routed) => accountOf(routed)));

    const signed = await Promise.all(
      rows.map(async (row) => row !== null && signedFor(row, raw, signature)),
    );

    return signed.includes(true) ? routes : null;
  },
  // An event that isn't the shape frontline reads is logged and left out, so the messages Meta
  // batched with it are still kept.
  receive: async (row, events, { raw, headers }) => {
    if (!(await signedFor(row, raw, headers['x-hub-signature-256']))) return null;

    const parsed = events.flatMap((event) => {
      const read = MetaEvent.safeParse(event);

      if (read.success) return [read.data];

      logger.warn({ accountId: row.id, issues: read.error.issues }, 'Meta event left out');

      return [];
    });

    const ownApps = await metaAppIdsOf(row);
    const clicks: Parameters<typeof recordClicks>[1] = [];
    const messages: InboundMessage[] = [];
    /** Each sender's last click so far, which a later one in the delivery must not replace. */
    const opened = new Map<string, Click>();

    for (const event of parsed) {
      if ('change' in event) {
        messages.push(...fromChange(row.provider, row.externalId, event.change));
        continue;
      }

      const { message, postback, sender, timestamp, recipient } = event;

      const ad =
        !message?.is_echo && !message?.is_deleted && recipient?.id === row.externalId
          ? adOf(row, message?.referral ?? postback?.referral ?? event.referral)
          : undefined;

      if (ad) {
        clicks.push({ senderId: sender.id, timestamp, ad });
        opened.set(sender.id, { timestamp, ad });
      }

      const keep = keepAd(row, sender.id, timestamp, opened.get(sender.id));

      for (const item of fromMessaging(event, ownApps)) {
        messages.push({
          ...item,
          agentContext: adContext(row, sender.id, timestamp, ad),
          kept: async (tx, kept) => {
            if ('kept' in item) await item.kept?.(tx, kept);
            await keep(tx, kept);
          },
        });
      }
    }

    return {
      beforeMessages: () => recordClicks(row, clicks),
      messages,
      reactions: parsed.flatMap((event): InboundReaction[] =>
        'reaction' in event && event.reaction
          ? [
              {
                threadId: event.sender.id,
                messageId: event.reaction.mid,
                author: { externalId: event.sender.id },
                emojis:
                  event.reaction.action === 'react' && event.reaction.emoji
                    ? [event.reaction.emoji]
                    : [],
              },
            ]
          : [],
      ),
    };
  },
};

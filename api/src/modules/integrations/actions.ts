import { createHash } from 'node:crypto';
import type { CoreCall } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { CONVERSATION_TIMELINE, SEND_ACTIONS } from '#/core.ts';
import { MAX_CARDS, MessageBlock } from '#/db/blocks.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { logger } from '#/logger.ts';
import { postMessage } from '../inbox/post.ts';
import { postOfThread } from './providers/metaWebhook.ts';
import { BUTTON_TEXT, BUTTON_TITLE, CARD_TEXT } from './providers/metaBlocks.ts';

/** A field core may leave out or send empty. */
const blank = (value: unknown) => value === undefined || value === null || value === '';

/**
 * A `key_values` field: each button's text and what tapping it does, in the order written. A
 * title Meta would cut is refused, so the inbox shows what the customer saw.
 */
const Choices = z.preprocess(
  (value) => (blank(value) ? {} : value),
  z.record(
    z.string().trim().min(1).max(BUTTON_TITLE),
    z.union([z.string(), z.number()]).transform(String),
  ),
);

/** A `json` field, which core sends as the value or, typed by hand, as its text. */
const json = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => {
    if (blank(value)) return [];

    if (typeof value !== 'string') return value;

    try {
      const parsed: unknown = JSON.parse(value);

      return parsed;
    } catch {
      return value;
    }
  }, schema);

const CardInput = z.object({
  title: z.string().trim().max(CARD_TEXT),
  text: z.string().trim().max(CARD_TEXT).nullish(),
  imageUrl: z.string().nullish(),
  url: z.string().nullish(),
  buttons: Choices.optional(),
});

/** What core POSTs for a step: its filled-in fields and the run's trigger event and subject. */
const Call = z.object({
  input: z.object({
    message: z.preprocess((value) => (blank(value) ? '' : value), z.string().trim().max(10_000)),
    imageUrl: z.string().trim().nullish(),
    buttons: Choices.optional(),
    quickReplies: Choices.optional(),
    cards: json(z.array(CardInput).max(MAX_CARDS)).optional(),
  }),
  context: z.object({
    event: z
      .object({
        subjectType: z.string().nullish(),
        subjectId: z.string().nullish(),
        entityType: z.string().nullish(),
        entityId: z.string().nullish(),
        payload: z
          .object({ conversationId: z.string().optional(), messageId: z.string().nullish() })
          .nullish(),
      })
      .nullish(),
    subject: z.object({ id: z.string() }).nullish(),
  }),
});

/**
 * A button from its text and what tapping it does: a web address opens it, `tel:` and a number
 * calls it, anything else is sent back as the customer's reply for an automation to answer.
 */
const buttonOf = (title: string, does: string): unknown => {
  const value = does.trim();

  if (/^https?:\/\//i.test(value)) return { type: 'link', title, url: value };

  if (/^tel:/i.test(value))
    return { type: 'call', title, phone: value.slice(4).replace(/[\s().-]/g, '') };

  return { type: 'reply', title, payload: value };
};

const buttonsOf = (choices: Record<string, string> = {}) =>
  Object.entries(choices).map(([title, does]) => buttonOf(title, does));

const orNull = (value: string | null | undefined) => value?.trim() || null;

/**
 * What the step shows besides its text, in the order it goes: the picture, the buttons under the
 * text, the cards, then the quick replies, which go with the last message.
 */
const blocksOf = (input: z.infer<typeof Call>['input']) => {
  const blocks: unknown[] = [
    ...(orNull(input.imageUrl) ? [{ kind: 'image', url: orNull(input.imageUrl) }] : []),
    ...(Object.keys(input.buttons ?? {}).length
      ? [{ kind: 'buttons', buttons: buttonsOf(input.buttons) }]
      : []),
    ...(input.cards ?? []).map((card) => ({
      kind: 'card',
      title: card.title,
      text: orNull(card.text),
      imageUrl: orNull(card.imageUrl),
      url: orNull(card.url),
      buttons: buttonsOf(card.buttons),
    })),
    ...(Object.keys(input.quickReplies ?? {}).length
      ? [
          {
            kind: 'quick_replies',
            replies: Object.entries(input.quickReplies ?? {}).map(([title, payload]) => ({
              title,
              payload,
            })),
          },
        ]
      : []),
  ];

  const parsed = z.array(MessageBlock).safeParse(blocks);

  if (!parsed.success)
    throw new ORPCError('BAD_REQUEST', { message: z.prettifyError(parsed.error) });

  const shown = parsed.data;

  if (!input.message && !shown.some((block) => block.kind === 'image' || block.kind === 'card'))
    throw new ORPCError('BAD_REQUEST', { message: 'Write a message, or add a picture or a card' });

  if (!input.message && shown.some((block) => block.kind === 'buttons'))
    throw new ORPCError('BAD_REQUEST', { message: 'Buttons go under a message: write one' });

  if (input.message.length > BUTTON_TEXT && shown.some((block) => block.kind === 'buttons'))
    throw new ORPCError('BAD_REQUEST', {
      message: `A message with buttons takes ${BUTTON_TEXT} characters at most`,
    });

  return shown;
};

const KINDS = new Map<string, string>(
  Object.entries(SEND_ACTIONS).map(([kind, action]) => [action.type, kind]),
);

/**
 * The conversation of `kind` the step answers: the one its trigger event is about or names, else
 * the run's customer's latest.
 */
const conversationOf = async (tx: Tx, kind: string, context: z.infer<typeof Call>['context']) => {
  const event = context.event;

  const conversationId =
    (event?.entityType === CONVERSATION_TIMELINE ? event.entityId : null) ??
    event?.payload?.conversationId;

  const customerId =
    context.subject?.id ?? (event?.subjectType === 'customer' ? event.subjectId : null);

  const match = conversationId
    ? eq(conversations.id, conversationId)
    : customerId
      ? eq(conversations.customerId, customerId)
      : undefined;

  if (!match) return undefined;

  const [found] = await tx
    .select({
      id: conversations.id,
      customerId: conversations.customerId,
      integrationId: conversations.integrationId,
      externalId: conversations.externalId,
    })
    .from(conversations)
    .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
    .where(and(match, eq(integrations.kind, kind)))
    .orderBy(desc(conversations.lastMessageAt), desc(conversations.id))
    .limit(1);

  return found;
};

const triggerCommentIn = async (
  tx: Tx,
  conversation: { id: string; externalId: string | null },
  { event }: z.infer<typeof Call>['context'],
) => {
  const messageId = event?.payload?.messageId;

  if (!messageId || !postOfThread(conversation.externalId)) return null;

  const [found] = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.id, messageId), eq(messages.conversationId, conversation.id)));

  if (!found)
    throw new ORPCError('UNPROCESSABLE_CONTENT', {
      message: 'No such comment in this conversation',
    });

  return found.id;
};

/** The provider a send step's `type` replies through, or undefined for another action. */
export const sendKindOf = (type: string) => KINDS.get(type);

/** The step's fields and run context, with the blocks it shows, or BAD_REQUEST with what's wrong. */
export const stepOf = (body: unknown) => {
  const parsed = Call.safeParse(body);

  if (!parsed.success)
    throw new ORPCError('BAD_REQUEST', { message: z.prettifyError(parsed.error) });

  return { ...parsed.data, blocks: blocksOf(parsed.data.input) };
};

/** The id of the message a step sends, the same each time core retries it with `key`. */
export const stepMessageId = (orgId: string, key: string) =>
  createHash('sha256').update(`${orgId}:${key}`).digest('base64url');

/**
 * Runs a send step (`SEND_ACTIONS`): a reply from the member the automation runs as, sent
 * through the conversation's adapter like any reply. Core retries a step with the same
 * idempotency `key`, which names the message, so a retry adds nothing.
 */
export const sendMessage = async (call: CoreCall, kind: string, body: unknown, key: string) => {
  const { input, context, blocks } = stepOf(body);

  const sent = await withOrg(call.orgId, async (tx) => {
    const conversation = await conversationOf(tx, kind, context);

    if (!conversation) return null;

    const message = await postMessage(tx, call, conversation, {
      id: stepMessageId(call.orgId, key),
      content: input.message,
      attachments: [],
      blocks,
      internal: false,
      mentionedUserIds: [],
      replyToId: await triggerCommentIn(tx, conversation, context),
    });

    return { messageId: message.id, conversationId: conversation.id, content: message.content };
  });

  if (!sent) {
    logger.info({ kind, runId: call.runId }, 'no conversation to reply in');
    throw new ORPCError('UNPROCESSABLE_CONTENT', {
      message: `The customer has no ${kind} conversation to reply in`,
    });
  }

  return sent;
};

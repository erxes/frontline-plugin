import { randomUUIDv7 } from 'node:crypto';
import { ORPCError } from '@orpc/server';
import { and, eq, sql } from 'drizzle-orm';
import { PLUGIN } from '#/config.ts';
import { CONVERSATION_EVENTS, MESSAGE_RECEIVED_EVENT } from '#/core.ts';
import type { MessageBlock } from '#/db/blocks.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import type { StoredFile } from '#/db/table.ts';
import { afterCustomerMessage } from './replies.ts';
import { waitEnded } from './replyClock.ts';
import {
  conversationLink,
  publishConversationEvents,
  signalArrival,
  signalConversations,
} from './shared.ts';
import { customerWrote, historyWrote, teamWrote } from './written.ts';

/**
 * Publishes a customer's message for automations, keyed by the message so a replay adds nothing.
 * The payload names the conversation and whether the bot may still answer it (`operator`).
 */
const publishMessageReceived = async (
  tx: Tx,
  orgId: string,
  payload: { conversationId: string; messageId: string; content: string } & Record<string, string>,
) => {
  await tx.execute(sql`select core_publish_event(
    p_org_id => ${orgId},
    p_source => ${PLUGIN},
    p_type => ${MESSAGE_RECEIVED_EVENT.type},
    p_payload => ${JSON.stringify(payload)}::jsonb,
    p_summary => 'Sent a message',
    p_link => ${conversationLink(payload.conversationId)},
    p_dedupe_key => ${`message:${payload.messageId}`}
  )`);
};

/** A customer's message an adapter received. */
export type Incoming = {
  integrationId: string;
  customerId: string;
  /** The conversation to add it to; without it, the provider's thread, else a new one. */
  conversationId?: string;
  externalConversationId?: string;
  externalId?: string;
  content: string;
  attachments?: StoredFile[];
  /** What the message shows besides its text, such as a form's answers. */
  blocks?: MessageBlock[];
  /** What only the adapter reads back, such as a mail's subject. */
  providerData?: Record<string, unknown>;
  /** The provider's id for the message this one answers, if the conversation has it. */
  quotedExternalId?: string;
  /** The event type a new message publishes for automations to start from. */
  event?: string;
  /** A member started it, as with an outgoing call, so no one hears it arrive. */
  outgoing?: boolean;
  /** The team wrote it outside erxes: kept as sent, by `sentBy` if a member did it here, and answers the customer. */
  fromTeam?: boolean;
  sentBy?: string;
  /**
   * When the provider says it was sent, for history loaded after the fact: kept at that moment,
   * with no event, reply clock, away message, assignment or arrival.
   */
  sentAt?: Date;
  occurredAt?: Date;
};

const receivedTimes = ({ sentAt, occurredAt }: Incoming) => ({
  // The inbox orders timestamp ties by ID. Providers can stamp a whole batch in one second.
  id: occurredAt ? randomUUIDv7() : undefined,
  createdAt: sentAt ?? occurredAt,
  queuedAt: sentAt,
});

const threadColumns = {
  id: conversations.id,
  customerId: conversations.customerId,
  operator: conversations.operator,
};

/** The conversation `incoming` belongs to, locked, or a new one with its `started` event. */
const conversationOf = async (tx: Tx, orgId: string, incoming: Incoming) => {
  const [integration] = await tx
    .select({
      channelId: integrations.channelId,
      isActive: integrations.isActive,
      kind: integrations.kind,
    })
    .from(integrations)
    .where(eq(integrations.id, incoming.integrationId));

  if (!integration?.isActive) throw new ORPCError('NOT_FOUND', { message: 'No such integration' });

  const match = incoming.conversationId
    ? eq(conversations.id, incoming.conversationId)
    : incoming.externalConversationId
      ? eq(conversations.externalId, incoming.externalConversationId)
      : undefined;

  if (match) {
    const [found] = await tx
      .select(threadColumns)
      .from(conversations)
      .where(
        and(
          match,
          eq(conversations.integrationId, incoming.integrationId),
          incoming.conversationId ? eq(conversations.customerId, incoming.customerId) : undefined,
        ),
      )
      .for('update');

    if (found) return { ...found, kind: integration.kind, channelId: integration.channelId };

    if (incoming.conversationId)
      throw new ORPCError('NOT_FOUND', { message: 'No such conversation' });
  }

  // Two messages of a new thread can arrive at once: the one that loses the insert waits for the
  // winner to commit, then joins its conversation.
  const startedAt = incoming.sentAt ?? incoming.occurredAt;

  const [created] = await tx
    .insert(conversations)
    .values({
      orgId,
      channelId: integration.channelId,
      integrationId: incoming.integrationId,
      customerId: incoming.customerId,
      externalId: incoming.externalConversationId,
      ...(startedAt && { createdAt: startedAt, lastMessageAt: startedAt }),
    })
    .onConflictDoNothing({
      target: [conversations.orgId, conversations.integrationId, conversations.externalId],
    })
    .returning(threadColumns);

  if (!created) {
    const [joined] = match
      ? await tx
          .select(threadColumns)
          .from(conversations)
          .where(and(match, eq(conversations.integrationId, incoming.integrationId)))
          .for('update')
      : [];

    if (!joined) throw new ORPCError('INTERNAL_SERVER_ERROR');

    return { ...joined, kind: integration.kind, channelId: integration.channelId };
  }

  if (!incoming.sentAt)
    await publishConversationEvents(tx, orgId, null, [
      {
        conversationId: created.id,
        customerId: created.customerId,
        type: CONVERSATION_EVENTS.started.type,
        summary: 'Started a conversation',
        payload: { integrationId: incoming.integrationId },
      },
    ]);

  return { ...created, kind: integration.kind, channelId: integration.channelId };
};

/** The id of the conversation's message with the provider's id `externalId`, if it has one. */
const messageWith = async (tx: Tx, conversationId: string, externalId: string | undefined) => {
  if (!externalId) return undefined;

  const [found] = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.externalId, externalId)));

  return found?.id;
};

/**
 * Adds a customer's message to its conversation in `tx`, starting one when it has none: the
 * conversation waits on a reply again (`replies.ts`), unread by everyone, and a resolved one
 * reopens; the channel's away message and auto-assignment follow. A new
 * message publishes `event` for automations. A message the provider sent before (`externalId`)
 * adds nothing. Returns the message, and its conversation when it changed, for the caller to
 * signal.
 */
export const receiveIn = async (tx: Tx, orgId: string, incoming: Incoming) => {
  const conversation = await conversationOf(tx, orgId, incoming);

  const replyToId = await messageWith(tx, conversation.id, incoming.quotedExternalId);

  const [message] = await tx
    .insert(messages)
    .values({
      orgId,
      conversationId: conversation.id,
      customerId: incoming.customerId,
      content: incoming.content,
      attachments: incoming.attachments ?? [],
      blocks: incoming.blocks ?? [],
      externalId: incoming.externalId,
      providerData: incoming.providerData,
      replyToId,
      ...receivedTimes(incoming),
      ...(incoming.fromTeam && {
        customerId: null,
        userId: incoming.sentBy,
        deliveryStatus: 'sent' as const,
        ...waitEnded(conversation.id),
      }),
    })
    .onConflictDoNothing()
    .returning();

  if (!message) {
    const [existing] = await tx
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversation.id),
          eq(messages.externalId, incoming.externalId ?? ''),
        ),
      );

    if (!existing) throw new ORPCError('INTERNAL_SERVER_ERROR');

    return { message: existing, changed: null };
  }

  // History and the team's own replies start nothing: no event, clock or arrival.
  if (incoming.sentAt || incoming.fromTeam) {
    await (incoming.sentAt
      ? historyWrote(tx, conversation.id, message, Boolean(incoming.fromTeam))
      : teamWrote(tx, conversation.id, message));

    return { message, changed: conversation };
  }

  const { started, replyPolicy } = await customerWrote(tx, conversation.id, message, incoming);

  if (incoming.event)
    await publishConversationEvents(tx, orgId, null, [
      {
        conversationId: conversation.id,
        customerId: conversation.customerId,
        type: incoming.event,
        summary: null,
        payload: {
          ...incoming.providerData,
          conversationId: conversation.id,
          messageId: message.id,
          integrationId: incoming.integrationId,
          content: message.content,
        },
      },
    ]);

  await publishMessageReceived(tx, orgId, {
    conversationId: conversation.id,
    customerId: conversation.customerId,
    integrationId: incoming.integrationId,
    kind: conversation.kind,
    operator: conversation.operator,
    messageId: message.id,
    content: message.content,
  });

  if (!incoming.outgoing) {
    await afterCustomerMessage(tx, orgId, conversation, {
      started,
      policy: replyPolicy,
      messageId: message.id,
    });
    await signalArrival(tx, orgId, { id: conversation.id, integrationId: incoming.integrationId });
  }

  return { message, changed: conversation };
};

/** `receiveIn` in a transaction of its own, which signals the conversation. Returns the message. */
export const receive = (orgId: string, incoming: Incoming) =>
  withOrg(orgId, async (tx) => {
    const { message, changed } = await receiveIn(tx, orgId, incoming);

    if (changed) await signalConversations(tx, orgId, [changed]);

    return message;
  });

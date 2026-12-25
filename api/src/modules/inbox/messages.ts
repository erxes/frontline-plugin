import { randomUUID } from 'node:crypto';
import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { INBOX_NOTIFICATIONS } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { MessageBlock } from '#/db/blocks.ts';
import type { Tx } from '#/db/client.ts';
import { messages } from '#/db/inbox.ts';
import { conversationAds } from '#/db/meta.ts';
import { Attachment, StoredFile } from '#/db/table.ts';
import { reads, writes } from '#/orpc.ts';
import { refuseSupport } from '../support.ts';
import { MailHeaderFields, MailRecipientsInput } from '../integrations/providers/mailData.ts';
import {
  privateDeliveries,
  PrivateDelivery,
} from '../integrations/providers/metaPrivateReplyResult.ts';
import { notifyMembers } from '../notify.ts';
import { orderOf, PageInput } from '../paging.ts';
import { refuseSentTemplate, ReplyOptions, replyOptions } from './replyOptions.ts';
import { Content, Html, withAgentHtml, writtenText } from './html.ts';
import { clearDraft } from './agentDrafts.ts';
import { takeOver } from './assign.ts';
import { mentionable } from './mentions.ts';
import { messageColumns, postMessage, queueSend } from './post.ts';
import { Reaction, reactionsOf } from './reactions.ts';
import { withoutParts } from './send.ts';
import {
  conversationById,
  conversationLink,
  conversationsFor,
  signalConversations,
  signalMembers,
} from './shared.ts';

export const Message = createSelectSchema(messages, {
  // Meta puts the whole reel or post caption in the name. Only uploads have a filename limit.
  attachments: () => z.array(StoredFile.extend({ name: z.string() })),
  blocks: () => z.array(MessageBlock),
})
  .omit({ orgId: true, providerData: true })
  .extend({
    ...MailHeaderFields,
    fromAgent: z.boolean(),
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    replyButtons: z.array(z.string()).nullable(),
  });

/** The message `id` of a conversation the caller sees, locked, or NOT_FOUND. */
const messageFor = async (tx: Tx, member: PluginMember, id: string) => {
  const [message] = await tx
    .select(messageColumns)
    .from(messages)
    .where(eq(messages.id, id))
    .for('update');

  if (!message) throw new ORPCError('NOT_FOUND', { message: 'No such message' });

  await conversationsFor(tx, member, [message.conversationId]);

  return message;
};

const quoted = alias(messages, 'quoted');

/** The ad that brought the message, all null for a message no ad brought. */
const MessageAd = {
  adOpenedAt: z.date().nullable(),
  adId: z.string().nullable(),
  adTitle: z.string().nullable(),
  adBody: z.string().nullable(),
  adUrl: z.string().nullable(),
  adPictureUrl: z.string().nullable(),
};

/**
 * A conversation's messages, newest first, `limit` at a time; the pinned ones only with `pinned`.
 * `canEdit` marks the caller's own; `reactions` are its emojis; `quotedContent` is the text of
 * the message a reply answers, so a quote shows when that one isn't loaded; the `ad…` fields are
 * the ad that brought the message.
 */
const list = reads(PERMISSIONS.inboxView)
  .route({
    summary: "List a conversation's messages, newest first and paged, or only the pinned ones",
  })
  .input(z.object({ conversationId: z.string(), pinned: z.boolean().default(false), ...PageInput }))
  .output(
    z.object({
      messages: z.array(
        Message.extend({
          ...PrivateDelivery,
          canEdit: z.boolean(),
          reactions: z.array(Reaction),
          quotedContent: z.string().nullable(),
          ...MessageAd,
        }),
      ),
      nextCursor: z.string().nullable(),
    }),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    const conversation = await conversationById(tx, member, input.conversationId);
    const delivery = privateDeliveries(tx, conversation.integrationId);

    const order = orderOf(messages);

    const rows = await tx
      .select({
        ...messageColumns,
        canEdit: sql<boolean>`coalesce(${messages.userId} = ${member.userId}, false)`,
        reactions: reactionsOf(member),
        quotedContent: quoted.content,
        adOpenedAt: conversationAds.openedAt,
        adId: conversationAds.adId,
        adTitle: conversationAds.title,
        adBody: conversationAds.body,
        adUrl: conversationAds.url,
        adPictureUrl: conversationAds.pictureUrl,
        privateStatus: delivery.status,
        privateRefusal: delivery.refusal,
        privateConversationId: delivery.conversationId,
      })
      .from(messages)
      .leftJoin(quoted, eq(quoted.id, messages.replyToId))
      .leftJoin(conversationAds, eq(conversationAds.messageId, messages.id))
      .leftJoin(delivery, eq(delivery.commentId, sql`${messages.providerData} ->> 'commentId'`))
      .where(
        and(
          eq(messages.conversationId, input.conversationId),
          input.pinned ? isNotNull(messages.pinnedAt) : undefined,
          order.after(input.cursor),
        ),
      )
      .orderBy(...order.orderBy)
      .limit(input.limit + 1);

    const { items, nextCursor } = await order.page(tx, rows, input.limit);

    return { messages: items.map(withAgentHtml), nextCursor };
  });

/**
 * A member's reply to the customer, or an internal note with `internal`, posted as `postMessage`
 * says: plain `content`, or rich text as `html`. Members it mentions hear of it. It answers
 * `replyToId`, whose text comes back as `quotedContent`.
 */
const create = writes(PERMISSIONS.inboxView)
  .route({
    summary:
      'Send a reply to the customer or an internal note in a conversation; mentioned members are notified',
  })
  .input(
    z.object({
      conversationId: z.string(),
      content: Content.default(''),
      html: Html.optional(),
      attachments: z.array(Attachment).max(20).default([]),
      internal: z.boolean().default(false),
      mentionedUserIds: z.array(z.string()).max(50).default([]),
      replyToId: z.string().nullable().default(null),
      ...ReplyOptions.shape,
      mailTo: MailRecipientsInput.optional(),
      mailCc: MailRecipientsInput.optional(),
      mailBcc: MailRecipientsInput.optional(),
      mailSubject: z.string().trim().max(500).optional(),
    }),
  )
  .output(Message.extend({ quotedContent: z.string().nullable() }))
  .handler(async ({ input, context: { tx, member, afterCommit } }) => {
    const text = writtenText(input);

    if (!text.content && input.attachments.length === 0)
      throw new ORPCError('BAD_REQUEST', { message: 'Write a message or attach a file' });

    const [conversation] = await conversationsFor(tx, member, [input.conversationId]);

    if (!conversation) throw new ORPCError('NOT_FOUND', { message: 'No such conversation' });

    const [answered] = input.replyToId
      ? await tx
          .select({ content: messages.content })
          .from(messages)
          .where(
            and(eq(messages.id, input.replyToId), eq(messages.conversationId, conversation.id)),
          )
      : [];

    if (input.replyToId && !answered)
      throw new ORPCError('BAD_REQUEST', { message: 'Reply to a message of this conversation' });

    const mentionedUserIds = await mentionable(tx, member, conversation, [
      ...input.mentionedUserIds,
      ...text.mentionedUserIds,
    ]);

    if (!input.internal) {
      await takeOver(tx, [conversation.id]);
      // The member answered, so a shadow agent's draft has had its turn.
      await clearDraft(tx, conversation.id);
    }

    const options = replyOptions(input, text.content);

    const mailData =
      !input.internal &&
      (input.mailTo?.length ||
        input.mailCc?.length ||
        input.mailBcc?.length ||
        input.mailSubject !== undefined)
        ? {
            ...(input.mailTo?.length
              ? { to: input.mailTo.map((address) => address.toLowerCase()) }
              : {}),
            ...(input.mailCc?.length
              ? { cc: input.mailCc.map((address) => address.toLowerCase()) }
              : {}),
            ...(input.mailBcc?.length
              ? { bcc: input.mailBcc.map((address) => address.toLowerCase()) }
              : {}),
            ...(input.mailSubject !== undefined ? { subject: input.mailSubject } : {}),
          }
        : undefined;

    const message = await postMessage(tx, member, conversation, {
      content: text.content,
      html: text.html,
      attachments: input.attachments,
      internal: input.internal,
      mentionedUserIds,
      replyToId: input.replyToId,
      providerData: options ?? mailData,
    });

    afterCommit(() =>
      notifyMembers(member.orgId, {
        kind: INBOX_NOTIFICATIONS.mentioned,
        title: 'You were mentioned in a conversation',
        link: conversationLink(conversation.id),
        userIds: mentionedUserIds,
        actorUserId: member.userId,
      }),
    );

    return { ...message, quotedContent: answered?.content ?? null };
  });

/** Changes the text of the caller's own message: plain `content`, or rich text as `html`. */
const update = writes(PERMISSIONS.inboxView)
  .route({ summary: 'Edit the text of a message you wrote' })
  .input(z.object({ id: z.string(), content: Content.default(''), html: Html.optional() }))
  .output(Message)
  .handler(async ({ input, context: { tx, member } }) => {
    const text = writtenText(input);

    if (!text.content) throw new ORPCError('BAD_REQUEST', { message: 'Write a message' });

    const message = await messageFor(tx, member, input.id);

    if (message.userId !== member.userId)
      throw new ORPCError('FORBIDDEN', { message: 'Only its author can change a message' });

    if (!message.internal) refuseSupport(member);

    await refuseSentTemplate(tx, input.id);

    const [updated] = await tx
      .update(messages)
      .set({
        content: text.content,
        html: text.html,
        editedAt: new Date(),
        providerData: withoutParts,
      })
      .where(eq(messages.id, input.id))
      .returning(messageColumns);

    if (!updated) throw new ORPCError('INTERNAL_SERVER_ERROR');

    const [conversation] = await conversationsFor(tx, member, [message.conversationId]);

    // A note stays in the inbox, so the visitor hears only of a reply.
    await (conversation && !message.internal
      ? signalConversations(tx, member.orgId, [conversation])
      : signalMembers(tx, member.orgId, [message.conversationId]));

    return updated;
  });

/** Pins a message to the top of its conversation, or unpins it with `pinned: false`. */
const pin = writes(PERMISSIONS.inboxView)
  .route({ summary: 'Pin a message to the top of its conversation, or unpin it' })
  .input(z.object({ id: z.string(), pinned: z.boolean().default(true) }))
  .output(Message)
  .handler(async ({ input, context: { tx, member } }) => {
    await messageFor(tx, member, input.id);

    const [updated] = await tx
      .update(messages)
      .set(
        input.pinned
          ? { pinnedAt: new Date(), pinnedBy: member.userId }
          : { pinnedAt: null, pinnedBy: null },
      )
      .where(eq(messages.id, input.id))
      .returning(messageColumns);

    if (!updated) throw new ORPCError('INTERNAL_SERVER_ERROR');

    await signalMembers(tx, member.orgId, [updated.conversationId]);

    return withAgentHtml(updated);
  });

/**
 * Sends a reply again that failed, or waited on its send past `SEND_DEADLINE`, as a new job with
 * its own attempts and deadline.
 */
const retry = writes(PERMISSIONS.inboxView)
  .route({ summary: 'Send a failed reply to the customer again' })
  .input(z.object({ id: z.string() }))
  .output(Message)
  .handler(async ({ input, context: { tx, member } }) => {
    refuseSupport(member);

    const message = await messageFor(tx, member, input.id);

    if (message.deliveryStatus !== 'failed')
      throw new ORPCError('CONFLICT', { message: 'Only a reply that failed can be sent again' });

    const [updated] = await tx
      .update(messages)
      .set({ deliveryStatus: 'queued', queuedAt: sql`now()` })
      .where(eq(messages.id, input.id))
      .returning(messageColumns);

    if (!updated) throw new ORPCError('INTERNAL_SERVER_ERROR');

    await queueSend(tx, member.orgId, updated.id, `${updated.id}:${randomUUID()}`);

    const [conversation] = await conversationsFor(tx, member, [message.conversationId]);

    await signalConversations(tx, member.orgId, conversation ? [conversation] : []);

    return withAgentHtml(updated);
  });

export const messageProcedures = { list, create, update, pin, retry };

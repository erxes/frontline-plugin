import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Tx, withOrg } from '#/db/client.ts';
import { integrations, messages, withoutParts } from '#/db/inbox.ts';
import { writesWithCore } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { refuseSupport } from '../support.ts';
import { ADAPTERS } from './adapters.ts';
import { Content, Html, writtenText } from './html.ts';
import { Message } from './messages.ts';
import { messageColumns } from './post.ts';
import { refuseSentTemplate } from './replyOptions.ts';
import {
  conversationById,
  conversationsFor,
  signalConversations,
  signalMembers,
} from './shared.ts';

const EditInput = z.object({
  id: z.string(),
  content: Content.default(''),
  html: Html.optional(),
});

const ownMessage = async (tx: Tx, member: PluginMember, id: string) => {
  const [message] = await tx.select().from(messages).where(eq(messages.id, id));

  if (!message) throw new ORPCError('NOT_FOUND', { message: 'No such message' });

  const conversation = await conversationById(tx, member, message.conversationId);

  if (message.userId !== member.userId)
    throw new ORPCError('FORBIDDEN', { message: 'Only its author can change a message' });

  if (!message.internal) refuseSupport(member);

  await refuseSentTemplate(tx, id);

  return { message, conversation };
};

/**
 * Checks the edit and puts it in the customer's copy, for a reply its provider has and lets
 * change. It reads in a transaction of its own and calls the provider once that ends, so a slow
 * provider holds no connection. `sent` is the provider's ids of the reply now, or null when only
 * erxes shows the edit; `status` is the delivery the edit was checked against.
 */
const editAtProvider = async (member: PluginMember, input: z.output<typeof EditInput>) => {
  const text = writtenText(input);

  if (!text.content) throw new ORPCError('BAD_REQUEST', { message: 'Write a message' });

  const { reach, status } = await withOrg(member.orgId, async (tx) => {
    const { message, conversation } = await ownMessage(tx, member, input.id);

    const [integration] = await tx
      .select({ id: integrations.id, kind: integrations.kind, config: integrations.config })
      .from(integrations)
      .where(eq(integrations.id, conversation.integrationId));

    const edit = ADAPTERS.get(integration?.kind ?? '')?.edit;

    if (!integration || !edit || message.internal) return { reach: null, status: undefined };

    if (message.deliveryStatus === 'sending')
      throw new ORPCError('CONFLICT', { message: 'It is being sent. Edit it in a moment' });

    const { externalId, deliveryStatus, providerData } = message;

    if (deliveryStatus !== 'sent' || !externalId) return { reach: null, status: deliveryStatus };

    return {
      status: deliveryStatus,
      reach: await edit(tx, {
        integration: { id: integration.id, config: integration.config },
        conversation,
        externalId,
        providerData,
        text: text.content,
        hasFiles: message.attachments.length > 0,
      }),
    };
  });

  const sent = await reach?.().catch((error: unknown) => {
    if (error instanceof ORPCError) throw error;

    throw new ORPCError('BAD_REQUEST', {
      message: error instanceof Error ? error.message : String(error),
    });
  });

  return { text, sent, status };
};

/**
 * Changes the text of the caller's own message: plain `content`, or rich text as `html`. The
 * provider is asked first, so its refusal changes nothing.
 */
const update = writesWithCore(PERMISSIONS.inboxView, EditInput, editAtProvider)
  .route({
    summary: 'Edit the text of a message you wrote; a sent Discord reply changes there too',
  })
  .output(Message)
  .handler(async ({ input, context: { tx, member, fromCore } }) => {
    const { text, sent, status } = fromCore;

    const [updated] = await tx
      .update(messages)
      .set({
        content: text.content,
        html: text.html,
        editedAt: new Date(),
        providerData: sent
          ? sql`coalesce(${messages.providerData}, '{}'::jsonb) || ${JSON.stringify({ parts: sent })}::jsonb`
          : withoutParts,
        ...(sent && { externalId: sent[0] }),
      })
      .where(
        and(
          eq(messages.id, input.id),
          status === undefined
            ? undefined
            : sql`${messages.deliveryStatus} is not distinct from ${status}`,
        ),
      )
      .returning(messageColumns);

    // Its send started while the edit was checked, so the customer may have the text before it.
    if (!updated)
      throw new ORPCError('CONFLICT', { message: 'It was just being sent. Edit it again' });

    const [conversation] = await conversationsFor(tx, member, [updated.conversationId]);

    // A note stays in the inbox, so the visitor hears only of a reply.
    await (conversation && !updated.internal
      ? signalConversations(tx, member.orgId, [conversation])
      : signalMembers(tx, member.orgId, [updated.conversationId]));

    return updated;
  });

export const editProcedures = { update };

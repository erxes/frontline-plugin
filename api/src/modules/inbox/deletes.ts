import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { writesWithCore } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { refuseSupport } from '../support.ts';
import { ADAPTERS } from './adapters.ts';
import { conversationById, conversationsFor, signalConversations } from './shared.ts';

/** A reply the provider has, which erxes sent, whoever wrote it. */
const sentReply = sql<boolean>`(${and(
  isNull(messages.customerId),
  eq(messages.internal, false),
  eq(messages.deliveryStatus, 'sent'),
  isNotNull(messages.externalId),
  isNull(messages.deletedAt),
)})`;

/** Whether the member may delete the message, in a conversation of this kind. */
export const canDelete = (member: PluginMember, kind: string) =>
  ADAPTERS.get(kind)?.remove && !member.support ? sentReply : sql<boolean>`false`;

/**
 * Marks the conversation's messages deleted and blanks what they said, so nothing of it is shown,
 * searched or read by an agent. The conversation's preview goes with its last message. Returns the
 * ids of those that weren't deleted before.
 */
export const markDeleted = async (tx: Tx, conversationId: string, ids: string[]) => {
  const deleted = await tx
    .update(messages)
    .set({
      deletedAt: new Date(),
      content: '',
      html: null,
      attachments: [],
      blocks: [],
      // Only who wrote it stays.
      providerData: sql`case when ${messages.providerData} ? 'agentId'
        then jsonb_build_object('agentId', ${messages.providerData} -> 'agentId') end`,
      pinnedAt: null,
      pinnedBy: null,
    })
    .where(
      and(
        eq(messages.conversationId, conversationId),
        inArray(messages.id, ids),
        isNull(messages.deletedAt),
      ),
    )
    .returning({ id: messages.id });

  await tx
    .update(conversations)
    .set({ content: '' })
    .where(
      and(
        eq(conversations.id, conversationId),
        sql`(select ${messages.deletedAt} is not null from ${messages}
          where ${messages.conversationId} = ${conversationId} and not ${messages.internal}
          order by ${messages.createdAt} desc, ${messages.id} desc limit 1)`,
      ),
    );

  return deleted.map(({ id }) => id);
};

const RemoveInput = z.object({ id: z.string() });

/**
 * Deletes the reply at its provider. It reads in a transaction of its own and calls the provider
 * once that ends, so a slow provider holds no connection.
 */
const removeAtProvider = async (member: PluginMember, { id }: z.output<typeof RemoveInput>) => {
  refuseSupport(member);

  const { reach, conversationId } = await withOrg(member.orgId, async (tx) => {
    const [message] = await tx
      .select({
        conversationId: messages.conversationId,
        externalId: messages.externalId,
        providerData: messages.providerData,
        sentReply,
      })
      .from(messages)
      .where(eq(messages.id, id));

    if (!message) throw new ORPCError('NOT_FOUND', { message: 'No such message' });

    const conversation = await conversationById(tx, member, message.conversationId);

    const [integration] = await tx
      .select({ id: integrations.id, kind: integrations.kind, config: integrations.config })
      .from(integrations)
      .where(eq(integrations.id, conversation.integrationId));

    const remove = ADAPTERS.get(integration?.kind ?? '')?.remove;
    const { externalId, providerData } = message;

    if (!integration || !remove || !message.sentReply || !externalId)
      throw new ORPCError('BAD_REQUEST', {
        message: 'Only a sent reply the provider lets the team take back can be deleted',
      });

    return {
      conversationId: conversation.id,
      reach: await remove(tx, {
        integration: { id: integration.id, config: integration.config },
        conversation,
        message: { externalId, providerData },
      }),
    };
  });

  await reach().catch((error: unknown) => {
    if (error instanceof ORPCError) throw error;

    throw new ORPCError('BAD_REQUEST', {
      message: error instanceof Error ? error.message : String(error),
    });
  });

  return { conversationId };
};

/**
 * Deletes a reply erxes sent, for the customer too; the thread keeps that there was one. The
 * provider is asked first, so its refusal changes nothing.
 */
const remove = writesWithCore(PERMISSIONS.inboxView, RemoveInput, removeAtProvider)
  .route({ summary: 'Delete a sent Discord reply, at Discord too; its text and files go' })
  .output(z.object({ id: z.string() }))
  .handler(async ({ input, context: { tx, member, fromCore } }) => {
    const conversation = await conversationsFor(tx, member, [fromCore.conversationId]);

    await markDeleted(tx, fromCore.conversationId, [input.id]);
    await signalConversations(tx, member.orgId, conversation);

    return { id: input.id };
  });

export const deleteProcedures = { remove };

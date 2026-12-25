import { createHash } from 'node:crypto';
import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { withOrg } from '#/db/client.ts';
import { messages } from '#/db/inbox.ts';
import { writesWithCore } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { conversationById } from '../../inbox/shared.ts';
import { refuseSupport } from '../../support.ts';
import { metaAccountIn } from './metaGraph.ts';
import { sendPrivateReply } from './metaPrivateReply.ts';
import { PrivateReplyResult } from './metaPrivateReplyResult.ts';
import { postOfThread } from './metaWebhook.ts';

const Input = z
  .object({
    conversationId: z.string().min(1).optional(),
    accountId: z.string().min(1).optional(),
    commentId: z.string().min(1).max(200).optional(),
    message: z.string().trim().min(1).max(10_000),
    idempotencyKey: z.string().min(1).max(200).optional(),
  })
  .refine(
    ({ conversationId, accountId, commentId }) => conversationId || (accountId && commentId),
    'Send conversationId, or accountId with commentId',
  );

type Target = Pick<z.infer<typeof Input>, 'conversationId' | 'accountId' | 'commentId'>;

const inConversation = (member: PluginMember, conversationId: string, commentId?: string) =>
  withOrg(member.orgId, async (tx) => {
    const conversation = await conversationById(tx, member, conversationId);

    if (!postOfThread(conversation.externalId))
      throw new ORPCError('BAD_REQUEST', { message: 'This conversation is not about a comment' });

    const { row } = await metaAccountIn(tx, conversation.integrationId);

    const [comment] = await tx
      .select({ externalId: messages.externalId })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNotNull(messages.customerId),
          commentId ? eq(messages.externalId, commentId) : isNotNull(messages.externalId),
        ),
      )
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(1);

    if (!comment?.externalId)
      throw new ORPCError('NOT_FOUND', { message: 'No such comment in this conversation' });

    return { accountId: row.id, commentId: comment.externalId };
  });

const targetOf = async (member: PluginMember, { conversationId, accountId, commentId }: Target) => {
  if (conversationId) return inConversation(member, conversationId, commentId);

  if (!member.can(PERMISSIONS.integrationManage))
    throw new ORPCError('FORBIDDEN', {
      message: `You need the ${PERMISSIONS.integrationManage} permission`,
    });

  if (!accountId || !commentId) throw new ORPCError('BAD_REQUEST');

  return { accountId, commentId };
};

const keyOf = (...parts: string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('base64url');

export const privateReply = writesWithCore(PERMISSIONS.inboxView, Input, async (member, input) => {
  refuseSupport(member);

  const target = await targetOf(member, input);
  const { message } = input;

  const result = await sendPrivateReply({
    ...target,
    orgId: member.orgId,
    message,
    idempotencyKey: input.idempotencyKey ?? keyOf(member.userId, target.commentId, message),
    actorUserId: member.userId,
  });

  if (!result) throw new ORPCError('NOT_FOUND');

  return result;
})
  .route({
    summary:
      'Answer a Facebook or Instagram comment with one private message; sent says whether it went, code why not',
  })
  .output(PrivateReplyResult)
  .handler(({ context: { fromCore } }) => fromCore);

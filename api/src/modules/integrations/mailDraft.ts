import { createHash } from 'node:crypto';
import type { CoreCall } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { type Tx, withOrg } from '#/db/client.ts';
import { messages } from '#/db/inbox.ts';
import { mailDrafts } from '#/db/mailDrafts.ts';
import { signalMembers } from '../inbox/shared.ts';
import { CallContext, conversationOf } from './actions.ts';
import { mailHeaderColumns, replySubject } from './providers/mailData.ts';

const Call = z.object({
  input: z.object({
    content: z.string().trim().min(1, 'The draft has no message').max(10_000),
    subject: z
      .string()
      .nullish()
      .transform((value) => value?.replaceAll(/\s+/g, ' ').trim().slice(0, 500) ?? ''),
    shouldResolve: z.boolean().nullish(),
  }),
  context: CallContext,
});

/** The mail the draft answers: the one that started the run, else the conversation's latest. */
const answeredMail = async (tx: Tx, conversationId: string, messageId?: string | null) => {
  const [mail] = await tx
    .select({ id: messages.id, subject: mailHeaderColumns.mailSubject })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        isNotNull(messages.customerId),
        messageId ? eq(messages.id, messageId) : undefined,
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);

  return mail;
};

const draftColumns = { draftId: mailDrafts.id, subject: mailDrafts.subject };

/**
 * Leaves a reply to the run's mail in its conversation, for a member to edit, send or delete. A
 * mail keeps the first draft it got. Core retries a step with the same `key`, which names the
 * draft and the reply it is sent as, so a retry after a member sent it drafts nothing.
 */
export const draftMail = async (call: CoreCall, body: unknown, key: string) => {
  const parsed = Call.safeParse(body);

  if (!parsed.success)
    throw new ORPCError('BAD_REQUEST', { message: z.prettifyError(parsed.error) });

  const { input, context } = parsed.data;
  const id = createHash('sha256').update(`${call.orgId}:${key}`).digest('base64url');

  return withOrg(call.orgId, async (tx) => {
    const conversation = await conversationOf(tx, 'mail', context);

    const mail =
      conversation && (await answeredMail(tx, conversation.id, context.event?.payload?.messageId));

    if (!mail)
      throw new ORPCError('UNPROCESSABLE_CONTENT', {
        message: 'The customer has no email to draft a reply to',
      });

    const conversationId = conversation.id;
    const subject = input.subject || replySubject(mail.subject ?? '');
    const [sent] = await tx.select({ id: messages.id }).from(messages).where(eq(messages.id, id));

    if (sent) return { draftId: id, subject, conversationId };

    const [drafted] = await tx
      .insert(mailDrafts)
      .values({
        id,
        orgId: call.orgId,
        conversationId,
        messageId: mail.id,
        subject,
        content: input.content,
        resolves: input.shouldResolve ?? false,
      })
      .onConflictDoNothing()
      .returning(draftColumns);

    if (drafted) {
      await signalMembers(tx, call.orgId, [conversationId]);

      return { ...drafted, conversationId };
    }

    const [kept] = await tx
      .select(draftColumns)
      .from(mailDrafts)
      .where(eq(mailDrafts.messageId, mail.id));

    if (!kept) throw new ORPCError('CONFLICT', { message: 'The draft was just sent or deleted' });

    return { ...kept, conversationId };
  });
};

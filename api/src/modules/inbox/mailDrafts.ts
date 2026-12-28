import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { asc, eq, getTableColumns } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import type { Tx } from '#/db/client.ts';
import { messages } from '#/db/inbox.ts';
import { mailDrafts } from '#/db/mailDrafts.ts';
import { reads, writes } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { mailHeaderColumns } from '../integrations/providers/mailData.ts';
import { refuseSupport } from '../support.ts';
import { takeOver } from './assign.ts';
import { postMessage } from './post.ts';
import { conversationById, conversationsFor, signalMembers } from './shared.ts';
import { moveToStatus } from './status.ts';

const MailDraft = createSelectSchema(mailDrafts).omit({ orgId: true });

/** The row without `org_id`, which the caller already knows. */
const { orgId: _orgId, ...draftColumns } = getTableColumns(mailDrafts);

const Input = z.object({ id: z.string() });

/** The draft and its conversation, locked, or NOT_FOUND once it was sent, deleted or never seen. */
const draftFor = async (tx: Tx, member: PluginMember, id: string) => {
  refuseSupport(member);

  const gone = new ORPCError('NOT_FOUND', { message: 'This draft was already sent or deleted' });

  const [found] = await tx
    .select({ conversationId: mailDrafts.conversationId })
    .from(mailDrafts)
    .where(eq(mailDrafts.id, id));

  if (!found) throw gone;

  const [conversation] = await conversationsFor(tx, member, [found.conversationId]);

  // Another member may have sent it while this one waited for the lock.
  const [draft] = await tx
    .select({ ...draftColumns, to: mailHeaderColumns.mailFrom })
    .from(mailDrafts)
    .innerJoin(messages, eq(messages.id, mailDrafts.messageId))
    .where(eq(mailDrafts.id, id));

  if (!conversation || !draft) throw gone;

  return { conversation, draft };
};

const list = reads(PERMISSIONS.inboxView)
  .route({ summary: 'List the replies automations drafted to the mails of a conversation' })
  .input(z.object({ conversationId: z.string() }))
  .output(z.array(MailDraft.extend({ to: z.string().nullable() })))
  .handler(async ({ input, context: { tx, member } }) => {
    await conversationById(tx, member, input.conversationId);

    return tx
      .select({ ...draftColumns, to: mailHeaderColumns.mailFrom })
      .from(mailDrafts)
      .innerJoin(messages, eq(messages.id, mailDrafts.messageId))
      .where(eq(mailDrafts.conversationId, input.conversationId))
      .orderBy(asc(mailDrafts.createdAt), asc(mailDrafts.id));
  });

const update = writes(PERMISSIONS.inboxView)
  .route({ summary: 'Change the subject and text of a drafted reply before it is sent' })
  .input(
    Input.extend({
      subject: z.string().trim().max(500),
      content: z.string().trim().min(1).max(10_000),
    }),
  )
  .output(MailDraft)
  .handler(async ({ input: { id, ...edit }, context: { tx, member } }) => {
    const { conversation } = await draftFor(tx, member, id);

    const [updated] = await tx
      .update(mailDrafts)
      .set(edit)
      .where(eq(mailDrafts.id, id))
      .returning(draftColumns);

    if (!updated) throw new ORPCError('INTERNAL_SERVER_ERROR');

    await signalMembers(tx, member.orgId, [conversation.id]);

    return updated;
  });

/**
 * Mails the draft as the member's reply to the mail it answers, and drops it. The reply takes the
 * draft's id, so an automation step core retries later finds it sent.
 */
const send = writes(PERMISSIONS.inboxView)
  .route({ summary: 'Send a drafted reply to the customer as your own' })
  .input(Input)
  .output(z.object({ messageId: z.string() }))
  .handler(async ({ input, context: { tx, member } }) => {
    const { conversation, draft } = await draftFor(tx, member, input.id);

    await tx.delete(mailDrafts).where(eq(mailDrafts.id, draft.id));
    await takeOver(tx, [conversation.id]);

    const message = await postMessage(tx, member, conversation, {
      id: draft.id,
      content: draft.content,
      attachments: [],
      internal: false,
      mentionedUserIds: [],
      replyToId: draft.messageId,
      providerData: { subject: draft.subject, ...(draft.to && { to: [draft.to] }) },
    });

    if (draft.resolves) await moveToStatus(tx, member, [conversation], 'resolved');

    return { messageId: message.id };
  });

const remove = writes(PERMISSIONS.inboxView)
  .route({ summary: 'Delete a drafted reply without sending it' })
  .input(Input)
  .output(z.object({ id: z.string() }))
  .handler(async ({ input, context: { tx, member } }) => {
    const { conversation, draft } = await draftFor(tx, member, input.id);

    await tx.delete(mailDrafts).where(eq(mailDrafts.id, draft.id));
    await signalMembers(tx, member.orgId, [conversation.id]);

    return { id: draft.id };
  });

export const mailDraftProcedures = { list, update, send, remove };

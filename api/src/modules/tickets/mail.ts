import { and, desc, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import type { Tx } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { ticketComments } from '#/db/ticketComments.ts';
import { tickets } from '#/db/tickets.ts';
import { MailData } from '../integrations/providers/mailData.ts';
import { withoutQuote } from '../integrations/providers/mailQuote.ts';
import { pipelineOfMailbox } from '../pipelines/mailbox.ts';
import { publishCustomerReplied } from './events.ts';
import { signalTickets } from './shared.ts';
import { fileTicket } from './tickets.ts';

/** How much of a mail a ticket shows, as its automation action takes; the inbox keeps the rest. */
const BODY_LENGTH = 10_000;

const NAME_LENGTH = 200;

type Mail = Pick<
  typeof messages.$inferSelect,
  | 'id'
  | 'orgId'
  | 'conversationId'
  | 'customerId'
  | 'content'
  | 'attachments'
  | 'externalId'
  | 'providerData'
>;

/** The messages of the conversations one mailbox has, whichever channel they arrived in. */
const mailsOf = (tx: Tx, accountId: string) =>
  tx
    .select({
      id: messages.id,
      conversationId: messages.conversationId,
      providerData: messages.providerData,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(
      integrations,
      and(eq(integrations.id, conversations.integrationId), eq(integrations.accountId, accountId)),
    )
    .$dynamic();

/** The newest open ticket the conversations are on: filed from one, or holding a mail of one. */
const openTicketOf = async (tx: Tx, conversationIds: string[]) => {
  const [ticket] = await tx
    .select({ id: tickets.id, customerId: tickets.customerId })
    .from(tickets)
    .where(
      and(
        eq(tickets.state, 'active'),
        or(
          inArray(tickets.conversationId, conversationIds),
          inArray(
            tickets.id,
            tx
              .select({ id: ticketComments.ticketId })
              .from(ticketComments)
              .innerJoin(messages, eq(messages.id, ticketComments.messageId))
              .where(inArray(messages.conversationId, conversationIds)),
          ),
        ),
      ),
    )
    .orderBy(desc(tickets.createdAt), desc(tickets.id))
    .limit(1);

  return ticket;
};

/** A subject without the reply and forward marks mail clients put before it. */
const bareSubject = (subject = '') =>
  subject
    .replace(/^(?:\s*(?:re|fwd?|aw|antw|sv|vs)(?:\s*\[\d+\])?\s*:)+/i, '')
    .trim()
    .toLowerCase();

/**
 * The open ticket `mail` answers: one on its thread, or on a thread its headers name, as when
 * someone copied in answers. A client that sends no such headers is matched by its subject, when
 * the sender's last mail had the same.
 */
const answeredTicket = async (tx: Tx, accountId: string, mail: Mail) => {
  const { root, inReplyTo, references = [], subject } = MailData.parse(mail.providerData ?? {});

  const named = [root, inReplyTo, references].flat().filter((id) => typeof id === 'string');

  const related = named.length
    ? await mailsOf(tx, accountId).where(inArray(messages.externalId, named))
    : [];

  const ticket = await openTicketOf(tx, [
    mail.conversationId,
    ...related.map((row) => row.conversationId),
  ]);

  if (ticket) return ticket;

  const [last] = await mailsOf(tx, accountId)
    .where(
      and(
        eq(conversations.customerId, mail.customerId ?? ''),
        isNotNull(messages.customerId),
        ne(messages.id, mail.id),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);

  const lastSubject = MailData.safeParse(last?.providerData ?? {}).data?.subject;

  return last && bareSubject(lastSubject) === bareSubject(subject)
    ? openTicketOf(tx, [last.conversationId])
    : undefined;
};

/** The name a mail's sender goes by, or null when it gives only their address. */
const senderName = (from: MailData['from']) => {
  const [sender] = [from].flat();

  return (typeof sender === 'object' && sender.name?.trim()) || null;
};

/**
 * Puts a new mail to the mailbox `accountId` on a ticket of the pipeline it feeds, in the
 * transaction that keeps the mail, so one delivered again adds nothing. An answer becomes a
 * customer's comment on its open ticket, without the history it quotes, and tells the ticket's
 * people; its status stays. Any other mail opens a ticket: the subject names it, the sender is its
 * customer and the pipeline's maker follows it.
 */
export const receiveTicketMail = async (tx: Tx, accountId: string, mail: Mail) => {
  const { orgId, customerId, attachments } = mail;
  const pipeline = await pipelineOfMailbox(tx, accountId);

  if (!pipeline || !customerId) return;

  // The mailbox may reach the inbox through another integration since the mail first came.
  const [seen] = await mailsOf(tx, accountId)
    .where(and(eq(messages.externalId, mail.externalId ?? ''), ne(messages.id, mail.id)))
    .limit(1);

  if (seen) return;

  const ticket = await answeredTicket(tx, accountId, mail);
  const { subject = '', from } = MailData.parse(mail.providerData ?? {});

  if (!ticket) {
    await fileTicket(tx, { orgId, userId: null }, pipeline, {
      name: subject.trim().slice(0, NAME_LENGTH) || 'Mail without a subject',
      description: mail.content.slice(0, BODY_LENGTH),
      statusId: pipeline.mailStatusId ?? undefined,
      customerId,
      conversationId: mail.conversationId,
      attachments,
      isPublic: !pipeline.approvePublic,
      subscribedUserIds: [pipeline.createdBy],
    });

    return;
  }

  const body = withoutQuote(mail.content).slice(0, BODY_LENGTH);

  if (!body && attachments.length === 0) return;

  await tx.insert(ticketComments).values({
    orgId,
    ticketId: ticket.id,
    body,
    attachments,
    messageId: mail.id,
    customerId,
    customerName: senderName(from),
  });
  await publishCustomerReplied(tx, orgId, { ticketId: ticket.id, customerId });
  await signalTickets(tx, { orgId }, [ticket]);
};

/** A member's mail on the ticket is its first response, and has them follow it. */
export const markAnswered = (tx: Tx, ticketId: string, userId: string) =>
  tx
    .update(tickets)
    .set({
      firstRespondedAt: sql`coalesce(${tickets.firstRespondedAt}, now())`,
      subscribedUserIds: sql`array(select distinct unnest(array_append(${tickets.subscribedUserIds}, ${userId})))`,
    })
    .where(eq(tickets.id, ticketId));

/**
 * Puts a mail that left, or failed, on the open ticket of its thread, so an answer from the inbox
 * or a bot shows there too, and refreshes the delivery of one already there.
 */
export const keepSentMail = async (tx: Tx, orgId: string, messageId: string) => {
  const [mail] = await tx
    .select({
      conversationId: messages.conversationId,
      content: messages.content,
      attachments: messages.attachments,
      userId: messages.userId,
      createdAt: messages.createdAt,
      accountId: integrations.accountId,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
    .where(eq(messages.id, messageId));

  if (!mail?.accountId || !(await pipelineOfMailbox(tx, mail.accountId))) return;

  const ticket = await openTicketOf(tx, [mail.conversationId]);

  if (!ticket) return;

  const [added] = await tx
    .insert(ticketComments)
    .values({
      orgId,
      ticketId: ticket.id,
      body: mail.content,
      attachments: mail.attachments,
      messageId,
      createdBy: mail.userId,
      createdAt: mail.createdAt,
    })
    .onConflictDoNothing()
    .returning({ createdBy: ticketComments.createdBy });

  if (added?.createdBy) await markAnswered(tx, ticket.id, added.createdBy);

  await signalTickets(tx, { orgId }, [ticket]);
};

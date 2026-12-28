import type { PluginMember } from '@erxes/plugin-sdk';
import { and, desc, eq, sql } from 'drizzle-orm';
import { core } from '#/core.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import type { StoredFile } from '#/db/table.ts';
import { ticketComments } from '#/db/ticketComments.ts';
import { pipelines, tickets } from '#/db/tickets.ts';
import { logger } from '#/logger.ts';
import { clearDraft } from '../inbox/agentDrafts.ts';
import { takeOver } from '../inbox/assign.ts';
import { postMessage } from '../inbox/post.ts';
import { sendOutboundMail } from '../integrations/providers/mailCompose.ts';
import { replySubject } from '../integrations/providers/mailData.ts';
import { suppressedAmong } from '../integrations/providers/mailSuppressions.ts';
import { feeds, pipelineOfMailbox } from '../pipelines/mailbox.ts';
import { seenTicket } from './shared.ts';

/**
 * The mail thread an answer on the ticket joins: its customer's last mail's, else the last one
 * the team sent, else the mail conversation it was filed from; while its mailbox feeds a pipeline.
 */
const threadOf = async (tx: Tx, ticket: { id: string; conversationId: string | null }) => {
  const [mailed] = await tx
    .select({ conversationId: messages.conversationId })
    .from(ticketComments)
    .innerJoin(messages, eq(messages.id, ticketComments.messageId))
    .where(eq(ticketComments.ticketId, ticket.id))
    .orderBy(sql`${ticketComments.customerId} is null`, desc(ticketComments.createdAt))
    .limit(1);

  const conversationId = mailed?.conversationId ?? ticket.conversationId;

  if (!conversationId) return undefined;

  const [thread] = await tx
    .select({
      id: conversations.id,
      customerId: conversations.customerId,
      integrationId: conversations.integrationId,
      accountId: integrationAccounts.id,
      from: integrationAccounts.externalId,
      // A mail thread's id starts with the address it is with.
      to: sql<string | null>`split_part(${conversations.externalId}, ' ', 1)`,
    })
    .from(conversations)
    .innerJoin(
      integrations,
      and(eq(integrations.id, conversations.integrationId), eq(integrations.kind, 'mail')),
    )
    .innerJoin(
      integrationAccounts,
      and(connectedAccount, eq(integrationAccounts.id, integrations.accountId)),
    )
    .where(eq(conversations.id, conversationId));

  return thread && (await pipelineOfMailbox(tx, thread.accountId)) ? thread : undefined;
};

/** The mailbox that feeds the ticket's pipeline, which starts a thread on a ticket without one. */
const mailboxOf = async (tx: Tx, ticketId: string) => {
  const [mailbox] = await tx
    .select({ integrationId: integrations.id, from: integrationAccounts.externalId })
    .from(tickets)
    .innerJoin(pipelines, eq(pipelines.id, tickets.pipelineId))
    .innerJoin(integrations, feeds)
    .innerJoin(
      integrationAccounts,
      and(connectedAccount, eq(integrationAccounts.id, integrations.accountId)),
    )
    .where(eq(tickets.id, ticketId));

  return mailbox;
};

/** The customer's email in core, or null while core can't say. */
const emailOf = async (orgId: string, customerId: string) => {
  try {
    return (await core.forOrg(orgId).customers.get({ id: customerId })).primaryEmail || null;
  } catch (error) {
    logger.warn({ err: error, orgId, customerId }, 'a ticket customer has no email');

    return null;
  }
};

/**
 * How an answer on the ticket is mailed: from which address, to which one, and in which thread, or
 * a new one from `integrationId`. `to` is null when the customer has no address, or one that
 * bounced or reported spam; null in all when no mailbox feeds the ticket's pipeline. It asks core,
 * so it opens its own transactions. NOT_FOUND when `member` doesn't see the ticket.
 */
export const mailTarget = async (member: PluginMember, ticketId: string) => {
  const { orgId } = member;

  const { name, customerId, thread, mailbox } = await withOrg(orgId, async (tx) => {
    const ticket = await seenTicket(tx, member, ticketId);
    const joined = await threadOf(tx, ticket);

    return {
      ...ticket,
      thread: joined,
      mailbox: joined ?? (await mailboxOf(tx, ticketId)),
    };
  });

  if (!mailbox) return null;

  const to = thread?.to || (customerId ? await emailOf(orgId, customerId) : null);

  const blocked = to ? await withOrg(orgId, (tx) => suppressedAmong(tx, [to])) : [];

  return {
    name,
    thread,
    integrationId: mailbox.integrationId,
    from: mailbox.from,
    to: blocked.length > 0 ? null : to,
  };
};

/**
 * Mails `answer` to `to` as `member`, in the ticket's thread or a new one named after the ticket,
 * as a reply in the inbox goes. Returns the message, whose delivery the comment shows.
 */
export const mailAnswer = async (
  tx: Tx,
  member: PluginMember,
  {
    name,
    thread,
    integrationId,
    to,
  }: Omit<NonNullable<Awaited<ReturnType<typeof mailTarget>>>, 'to' | 'from'> & { to: string },
  answer: { content: string; attachments: StoredFile[] },
) => {
  if (!thread)
    return sendOutboundMail(tx, member, {
      ...answer,
      integrationId,
      to: [to],
      cc: [],
      bcc: [],
      subject: replySubject(name),
    });

  await takeOver(tx, [thread.id]);
  await clearDraft(tx, thread.id);

  const message = await postMessage(tx, member, thread, {
    ...answer,
    internal: false,
    mentionedUserIds: [],
    replyToId: null,
  });

  return { conversationId: thread.id, messageId: message.id };
};

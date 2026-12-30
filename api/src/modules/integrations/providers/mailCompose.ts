import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { core, CONVERSATION_EVENTS } from '#/core.ts';
import type { Tx } from '#/db/client.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { Attachment } from '#/db/table.ts';
import { readsWithCore, writes } from '#/orpc.ts';
import { channelFor } from '#/modules/channels/access.ts';
import { Content, Html, writtenText } from '#/modules/inbox/html.ts';
import { postMessage } from '#/modules/inbox/post.ts';
import { customerFor } from '#/modules/inbox/customers.ts';
import { refuseSupport } from '#/modules/support.ts';
import { conversationsFor, publishConversationEvents } from '#/modules/inbox/shared.ts';
import { accountRow } from '../store.ts';
import { newMessageId } from './mail.ts';
import { type MailData, MailRecipientsInput } from './mailData.ts';
import { suppressedAmong } from './mailSuppressions.ts';

const AccountConfig = z.object({ accountId: z.string() });

const uniqueEmails = (list: string[]) => [...new Set(list.map((address) => address.toLowerCase()))];

/** Validates the mailbox, channel access and recipients before creating an outbound mail thread. */
const prepareOutboundMail = async (
  tx: Tx,
  member: PluginMember,
  integrationId: string,
  recipients: { to: string[]; cc: string[]; bcc: string[] },
) => {
  const [integration] = await tx
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.id, integrationId),
        eq(integrations.kind, 'mail'),
        eq(integrations.isActive, true),
      ),
    );

  if (!integration) throw new ORPCError('NOT_FOUND', { message: 'No such mail integration' });

  await channelFor(tx, member, integration.channelId, { change: false });

  const to = uniqueEmails(recipients.to);
  const cc = uniqueEmails(recipients.cc);
  const bcc = uniqueEmails(recipients.bcc);
  const blocked = await suppressedAmong(tx, [...to, ...cc, ...bcc]);

  if (blocked.length > 0)
    throw new ORPCError('BAD_REQUEST', {
      message: `${blocked[0]} bounced or reported spam, so it isn't mailed`,
    });

  const primaryTo = to[0];

  if (!primaryTo) throw new ORPCError('BAD_REQUEST', { message: 'Add at least one recipient' });

  const account = await accountRow(tx, AccountConfig.parse(integration.config).accountId);

  return { integration, account, to, cc, bcc, primaryTo };
};

/** Starts an outbound email conversation from an active channel mailbox. */
export const sendOutboundMail = async (
  tx: Tx,
  member: PluginMember,
  input: {
    integrationId: string;
    to: string[];
    cc: string[];
    bcc: string[];
    subject: string;
    content: string;
    html?: string;
    attachments: z.infer<typeof Attachment>[];
  },
) => {
  const text = writtenText({ content: input.content, html: input.html });

  if (!text.content && input.attachments.length === 0)
    throw new ORPCError('BAD_REQUEST', { message: 'Write a message or attach a file' });

  const { integration, account, to, cc, bcc, primaryTo } = await prepareOutboundMail(
    tx,
    member,
    input.integrationId,
    input,
  );

  const root = newMessageId(account.externalId);

  const customerId = await customerFor(member.orgId, {
    source: 'mail',
    externalId: primaryTo,
    firstName: primaryTo,
    email: primaryTo,
  });

  const [conversation] = await tx
    .insert(conversations)
    .values({
      orgId: member.orgId,
      channelId: integration.channelId,
      integrationId: integration.id,
      customerId,
      // The thread inbound mail joins: the recipient's part of the thread this mail begins.
      externalId: `${primaryTo} ${root}`,
    })
    .returning({
      id: conversations.id,
      customerId: conversations.customerId,
      integrationId: conversations.integrationId,
    });

  if (!conversation) throw new ORPCError('INTERNAL_SERVER_ERROR');

  await publishConversationEvents(tx, member.orgId, member.userId, [
    {
      conversationId: conversation.id,
      customerId,
      type: CONVERSATION_EVENTS.started.type,
      summary: 'Started a conversation',
      payload: { integrationId: integration.id },
    },
  ]);

  const message = await postMessage(tx, member, conversation, {
    content: text.content,
    html: text.html,
    attachments: input.attachments,
    internal: false,
    mentionedUserIds: [],
    replyToId: null,
    providerData: {
      subject: input.subject,
      root,
      from: [account.externalId.toLowerCase()],
      to,
      ...(cc.length > 0 ? { cc } : {}),
      ...(bcc.length > 0 ? { bcc } : {}),
    } satisfies MailData,
  });

  return { conversationId: conversation.id, messageId: message.id };
};

/**
 * Writes a new mail from a channel's mailbox: the recipient becomes, or stays, a core customer,
 * and the mail opens a conversation in that channel that their replies join. It is queued like
 * any reply. An address that bounced or reported spam is refused.
 */
const compose = writes(PERMISSIONS.inboxView)
  .route({
    summary:
      "Send a new email from a channel's mailbox, opening a conversation; bounced or spam-reporting addresses are refused",
  })
  .input(
    z.object({
      integrationId: z.string(),
      to: z.union([z.email().max(320), MailRecipientsInput.min(1)]),
      cc: MailRecipientsInput.default([]),
      bcc: MailRecipientsInput.default([]),
      subject: z.string().trim().min(1).max(500),
      content: Content.default(''),
      html: Html.optional(),
      attachments: z.array(Attachment).max(20).default([]),
    }),
  )
  .output(z.object({ conversationId: z.string(), messageId: z.string() }))
  .handler(async ({ input, context: { tx, member } }) => {
    refuseSupport(member);

    return sendOutboundMail(tx, member, {
      ...input,
      to: Array.isArray(input.to) ? input.to : [input.to],
    });
  });

/**
 * Forwards an email message to one or more recipients through the same mailbox, opening a
 * conversation with the primary recipient so any reply joins their thread.
 */
const forward = writes(PERMISSIONS.inboxView)
  .route({
    summary: "Forward an email message through its conversation's mailbox to new recipients",
  })
  .input(
    z.object({
      messageId: z.string(),
      to: MailRecipientsInput.min(1),
      cc: MailRecipientsInput.default([]),
      bcc: MailRecipientsInput.default([]),
      subject: z.string().trim().min(1).max(500),
      content: Content.default(''),
      html: Html.optional(),
      attachments: z.array(Attachment).max(20).default([]),
    }),
  )
  .output(z.object({ conversationId: z.string(), messageId: z.string() }))
  .handler(async ({ input, context: { tx, member } }) => {
    refuseSupport(member);

    const [source] = await tx
      .select({ conversationId: messages.conversationId, internal: messages.internal })
      .from(messages)
      .where(eq(messages.id, input.messageId));

    if (!source) throw new ORPCError('NOT_FOUND', { message: 'No such message' });

    if (source.internal)
      throw new ORPCError('BAD_REQUEST', { message: 'Internal notes cannot be forwarded' });

    const [conversation] = await conversationsFor(tx, member, [source.conversationId]);

    if (!conversation) throw new ORPCError('NOT_FOUND', { message: 'No such conversation' });

    return sendOutboundMail(tx, member, {
      integrationId: conversation.integrationId,
      to: input.to,
      cc: input.cc,
      bcc: input.bcc,
      subject: input.subject,
      content: input.content,
      html: input.html,
      attachments: input.attachments,
    });
  });

/**
 * Who a new mail may go to: core's customers the search finds, one row for each of their
 * addresses, less those that bounced or reported spam.
 */
const recipients = readsWithCore(
  PERMISSIONS.inboxView,
  z.object({ search: z.string().trim().max(200).default('') }),
  async (member, input) =>
    (
      await core
        .forOrg(member.orgId)
        .customers.list({ search: input.search || undefined, limit: 20 })
    ).data,
)
  .route({
    summary:
      'Search customers to email, one result per address, without bounced or spam-reporting ones',
  })
  .output(
    z.array(
      z.object({
        customerId: z.string(),
        firstName: z.string().nullable(),
        lastName: z.string().nullable(),
        email: z.string(),
      }),
    ),
  )
  .handler(async ({ context: { tx, fromCore: data } }) => {
    const rows = data.flatMap(({ id, firstName, lastName, primaryEmail, emails }) =>
      [...new Set([primaryEmail, ...emails].flatMap((email) => email?.toLowerCase() ?? []))].map(
        (email) => ({ customerId: id, firstName, lastName, email }),
      ),
    );

    const suppressed = new Set(
      await suppressedAmong(
        tx,
        rows.map((row) => row.email),
      ),
    );

    return rows.filter((row) => !suppressed.has(row.email));
  });

export const composeProcedures = { compose, forward, recipients };

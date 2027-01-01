import { ORPCError } from '@orpc/server';
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { Tx } from '#/db/client.ts';
import { customerLinks, messages } from '#/db/inbox.ts';
import type { Adapter, Outgoing } from '../inbox/adapters.ts';
import { mentionsIn, plainText } from '../inbox/html.ts';
import { afterSend } from './providers/whatsapp/receipts.ts';
import { markRefused } from './health.ts';
import type { AccountRow, ProviderName } from './provider.ts';
import { providerOf } from './providers/index.ts';

/** The provider's ids of the parts of a reply an earlier attempt sent, kept in `providerData`. */
const Parts = z.array(z.string()).default([]);

import { accountRow } from './store.ts';
import { addressesOf, MailData } from './providers/mailData.ts';

/** An integration of a provider's kind names the connected account its conversations go through. */
const AccountConfig = z.object({ accountId: z.string().min(1) });

/** Fallback recipient email for an imported mail thread missing `external_id` or `customer_links`. */
const mailFallbackAddress = (
  messageData: Record<string, unknown> | null | undefined,
  last: { customerId: string | null; providerData: Record<string, unknown> | null } | undefined,
  mailbox?: string,
) => {
  const explicit = addressesOf(MailData.safeParse(messageData ?? {}).data?.to)[0];

  if (explicit) return explicit;

  const parsed = MailData.safeParse(last?.providerData ?? {}).data;

  const candidates = last?.customerId
    ? [...addressesOf(parsed?.from), ...addressesOf(parsed?.to)]
    : [...addressesOf(parsed?.to), ...addressesOf(parsed?.from)];

  const self = mailbox?.toLowerCase();

  return candidates.find((address) => address !== self) ?? candidates[0] ?? null;
};

/**
 * What a reply answers: the customer's id at the provider and the last message it follows, the
 * customer's or one a member began the thread with, such as a new mail. A customer with several
 * ids at the provider, as after a merge, is answered at the one the thread is with: a direct
 * thread is the sender's id, a comment thread ends with it. Otherwise their latest id.
 */
const replyContext = async (
  tx: Tx,
  provider: ProviderName,
  conversation: { id: string; externalId: string; customerId: string },
  messageData?: Record<string, unknown> | null,
  mailbox?: string,
) => {
  const thread = conversation.externalId;

  const [link] = await tx
    .select({ externalId: customerLinks.externalId })
    .from(customerLinks)
    .where(
      and(
        eq(customerLinks.source, provider),
        eq(customerLinks.customerId, conversation.customerId),
      ),
    )
    .orderBy(
      sql`${customerLinks.externalId} = ${thread} desc`,
      sql`right(${thread}, length(${customerLinks.externalId}) + 1) = ':' || ${customerLinks.externalId} desc`,
      desc(customerLinks.createdAt),
    )
    .limit(1);

  const conversationId = conversation.id;

  const [last] = await tx
    .select({
      externalId: messages.externalId,
      customerId: messages.customerId,
      providerData: messages.providerData,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        or(isNotNull(messages.customerId), isNotNull(messages.providerData)),
        isNotNull(messages.externalId),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);

  const to =
    link?.externalId ??
    (provider === 'mail' ? mailFallbackAddress(messageData, last, mailbox) : null);

  if (!to) throw new ORPCError('NOT_FOUND', { message: 'The customer has no id at the provider' });

  return {
    to,
    replyTo: last?.externalId
      ? { externalId: last.externalId, providerData: last.providerData, createdAt: last.createdAt }
      : null,
  };
};

const quoted = alias(messages, 'quoted');

/** The message a reply explicitly quotes (`replyToId`), if it has a provider id or mail data. */
const quotedMessageOf = async (tx: Tx, messageId: string) => {
  const [row] = await tx
    .select({
      externalId: quoted.externalId,
      providerData: quoted.providerData,
      createdAt: quoted.createdAt,
    })
    .from(messages)
    .innerJoin(quoted, eq(quoted.id, messages.replyToId))
    .where(eq(messages.id, messageId));

  return row ?? null;
};

/** The integration's account, opened, with the thread and what a reply answers at the provider. */
const threadOf = async (
  tx: Tx,
  provider: ProviderName,
  {
    integration,
    conversation,
    messageData,
  }: Pick<Outgoing, 'integration' | 'conversation'> & {
    messageData?: Record<string, unknown> | null;
  },
) => {
  const { accountId } = AccountConfig.parse(integration.config);

  if (!conversation.externalId && provider !== 'mail')
    throw new ORPCError('BAD_REQUEST', {
      message: 'The conversation has no thread at the provider',
    });

  const row = await accountRow(tx, accountId);

  const context = await replyContext(
    tx,
    provider,
    { ...conversation, externalId: conversation.externalId ?? '' },
    messageData,
    row.externalId,
  );

  const threadId = conversation.externalId ?? context.to;

  return {
    row,
    account: providerOf(row.provider).open(row),
    threadId,
    context,
  };
};

/**
 * A reply's text, each customer it mentions written with the provider's `mention`. One the
 * provider doesn't know, or any without `mention`, goes by name.
 */
const textOf = async (
  tx: Tx,
  provider: ProviderName,
  { content, html }: Outgoing['message'],
  mention?: (externalId: string) => string,
) => {
  const ids = html && mention ? mentionsIn(html) : [];

  if (!html || !mention || ids.length === 0) return content;

  const links = await tx
    .select({ customerId: customerLinks.customerId, externalId: customerLinks.externalId })
    .from(customerLinks)
    .where(and(eq(customerLinks.source, provider), inArray(customerLinks.customerId, ids)))
    .orderBy(asc(customerLinks.createdAt));

  // A merged customer has several ids there, and the latest stays in the map.
  const externalIds = new Map(links.map((link) => [link.customerId, link.externalId]));

  return plainText(html, (id) => {
    const externalId = externalIds.get(id);

    return externalId && mention(externalId);
  });
};

/** `call` through `row`; a token the provider refused marks the account broken at once. */
const through = <T>(row: AccountRow, call: () => Promise<T>) =>
  call().catch(async (error: unknown) => {
    await markRefused(row, error);

    throw error;
  });

const adapterOf = (provider: ProviderName, label: string): Adapter => ({
  kind: provider,
  label,
  config: AccountConfig,
  send: async (tx, outgoing) => {
    const { message } = outgoing;

    const { row, account, threadId, context } = await threadOf(tx, provider, {
      ...outgoing,
      messageData: message.providerData,
    });

    const quotedRow = await quotedMessageOf(tx, message.id);
    const text = await textOf(tx, provider, message, account.mention);

    const replyTo =
      provider === 'mail' && quotedRow?.externalId
        ? {
            externalId: quotedRow.externalId,
            providerData: quotedRow.providerData,
            createdAt: quotedRow.createdAt,
          }
        : context.replyTo;

    return async (record) => ({
      externalId: await through(row, () =>
        account.send({
          threadId,
          messageId: message.id,
          text,
          byBot: message.userId === null,
          html: message.html,
          attachments: message.attachments,
          blocks: message.blocks,
          providerData: message.providerData,
          parts: { sent: Parts.parse(message.providerData?.parts), record },
          quotedId: quotedRow?.externalId ?? null,
          to: context.to,
          replyTo,
        }),
      ),
    });
  },
  react: async (tx, { emoji, emojis, ...outgoing }) => {
    const { row, account, threadId, context } = await threadOf(tx, provider, outgoing);
    const { externalId, providerData } = outgoing.message;
    const { react } = account;

    if (!react || !externalId)
      throw new ORPCError('BAD_REQUEST', {
        message: `${label} takes no reactions on this message`,
      });

    return () =>
      through(row, () =>
        react({ threadId, to: context.to, message: { externalId, providerData }, emoji, emojis }),
      );
  },
  typing: async (tx, waiting) => {
    const { row, account, threadId } = await threadOf(tx, provider, waiting);
    const { typing } = account;

    return typing
      ? { everyMs: typing.everyMs, show: () => through(row, () => typing.show(threadId)) }
      : null;
  },
});

/** The inbox's adapters for the providers' integrations, by kind. */
export const PROVIDER_ADAPTERS = [
  adapterOf('facebook', 'Facebook Messenger'),
  adapterOf('instagram', 'Instagram'),
  { ...adapterOf('whatsapp', 'WhatsApp'), structured: true, settled: afterSend },
  adapterOf('telegram', 'Telegram'),
  adapterOf('discord', 'Discord'),
  adapterOf('mail', 'Email'),
];

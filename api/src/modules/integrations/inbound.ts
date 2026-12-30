import { and, eq, inArray } from 'drizzle-orm';
import pLimit from 'p-limit';
import { MESSAGE_RECEIVED, refusedByCore } from '#/core.ts';
import { refusedData, type Tx, withOrg } from '#/db/client.ts';
import {
  conversations,
  customerLinks,
  integrations,
  messageReactions,
  messages,
} from '#/db/inbox.ts';
import { logger } from '#/logger.ts';
import { submitToAgent } from '../inbox/agent.ts';
import { customerFor } from '../inbox/customers.ts';
import { markDeleted } from '../inbox/deletes.ts';
import { receiveIn } from '../inbox/receive.ts';
import { signalConversations, signalMembers } from '../inbox/shared.ts';
import { FileRefused, storeFile } from '../files.ts';
import { markRefused } from './health.ts';
import { askProfiles } from './pictures.ts';
import {
  type AccountRow,
  type InboundMessage,
  type InboundReaction,
  inOrder,
  type ProviderName,
} from './provider.ts';
import { providerOf } from './providers/index.ts';
import { activeIntegrationOf, stillConnected } from './store.ts';
import { offeredHere } from './taps.ts';

/** The event a provider's new message publishes, for the providers that have one. */
const RECEIVED: Partial<Record<ProviderName, { type: string }>> = MESSAGE_RECEIVED;

const integrationOf = (row: AccountRow) => withOrg(row.orgId, (tx) => activeIntegrationOf(tx, row));

/** How many of a delivery's authors are found or made in core at once. */
const AUTHORS_AT_ONCE = 4;

/**
 * The core customer of each author of `inbound`, by their provider id, each asked for once, with
 * their profile checked in the background. An author core refuses, such as a name with a NUL
 * byte, is logged and left out.
 */
const customersOf = async (row: AccountRow, inbound: InboundMessage[]) => {
  const authors = new Map<string, InboundMessage['author']>();

  for (const { author } of inbound)
    if (author.name || !authors.has(author.externalId)) authors.set(author.externalId, author);

  const limit = pLimit(AUTHORS_AT_ONCE);
  const { whoIs, pictureOf } = providerOf(row.provider).open(row);

  const found = await Promise.all(
    [...authors.values()].map((author) =>
      limit(async () => {
        const customerId = await customerFor(row.orgId, {
          source: row.provider,
          externalId: author.externalId,
          firstName: author.name || author.externalId,
          email: author.email,
          phone: author.phone,
          whoIs: author.name ? undefined : () => whoIs(author.externalId),
        }).catch((error: unknown) => {
          if (!refusedByCore(error)) throw error;

          logger.error(
            { err: error, accountId: row.id, author: author.externalId },
            'core refused the author, their messages skipped',
          );

          return null;
        });

        return [author.externalId, customerId] as const;
      }),
    ),
  );

  const customers = new Map(
    found.flatMap(([id, customerId]) => (customerId ? [[id, customerId] as const] : [])),
  );

  if (customers.size && pictureOf) await askProfiles(row, [...customers.keys()], authors);

  return customers;
};

/** Whether the inbox already has `message`, so a repeated delivery doesn't fetch its files again. */
const alreadyKept = (orgId: string, integrationId: string, message: InboundMessage) =>
  withOrg(orgId, async (tx) => {
    const [kept] = await tx
      .select({ id: messages.id })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          eq(conversations.integrationId, integrationId),
          eq(conversations.externalId, message.threadId),
          eq(messages.externalId, message.messageId),
        ),
      )
      .limit(1);

    return kept !== undefined;
  });

/**
 * The text and attachments of `message` with the files the provider holds kept in core's storage.
 * A file the provider or core refuses is logged and named in the text, so the message still
 * reaches the inbox and the member knows something is missing. Any other failure throws, so the
 * provider or the job delivers the message again.
 */
const withFiles = async (row: AccountRow, integrationId: string, message: InboundMessage) => {
  const files = message.files ?? [];

  if (files.length === 0 || (await alreadyKept(row.orgId, integrationId, message)))
    return { content: message.text, attachments: message.attachments };

  const kept = await Promise.all(
    files.map(async (file) =>
      file
        .bytes()
        .then((bytes) =>
          storeFile(row.orgId, { name: file.name, contentType: file.contentType, bytes }),
        )
        .catch(async (error: unknown) => {
          if (!(error instanceof FileRefused)) throw error;

          await markRefused(row, error);

          logger.warn(
            { err: error, accountId: row.id, messageId: message.messageId, file: file.name },
            'inbound file not kept',
          );

          return file.name;
        }),
    ),
  );

  const lost = kept.filter((file) => typeof file === 'string');

  return {
    content: [message.text, ...lost.map((name) => `[${name} could not be saved]`)]
      .filter(Boolean)
      .join('\n\n'),
    attachments: [...message.attachments, ...kept.filter((file) => typeof file !== 'string')],
  };
};

/**
 * Hands what reached an account to the inbox: each author is found or made a core customer once,
 * and each message joins its thread's conversation in order, in a transaction of its own that
 * also runs `saved`, so a caller can note how far it got. The inbox hears once, at the end. A
 * failure throws after the messages before it are kept, so the provider or the job delivers the
 * rest again; a message delivered twice adds nothing. A message Postgres refuses, or whose author
 * core refuses, would fail every time, so it is logged and skipped. An account no channel uses keeps nothing.
 * A new message `forAgent` goes to the integration's core agent once it committed, unless it taps
 * a button an automation offered, which that automation answers; history (`sentAt`) is kept as it
 * happened and goes to no one.
 */
export const deliverInbound = async <T extends InboundMessage>(
  row: AccountRow,
  inbound: T[],
  saved?: (tx: Tx, message: T) => Promise<unknown>,
) => {
  if (!inbound.length) return;

  const integrationId = await integrationOf(row);

  if (!integrationId) {
    logger.info(
      { accountId: row.id, provider: row.provider },
      'messages for an account no channel uses',
    );

    return;
  }

  const customers = await customersOf(row, inbound);
  const changed: { id: string; customerId: string }[] = [];

  try {
    await inOrder(inbound, async (message) => {
      const customerId = customers.get(message.author.externalId);

      // Core refused its author, and would every time.
      if (!customerId) {
        await withOrg(row.orgId, async (tx) => saved?.(tx, message));

        return;
      }

      // Core's storage is asked before the transaction opens.
      const { content, attachments } = await withFiles(row, integrationId, message);

      const asked = await withOrg(row.orgId, async (tx) => {
        if (!(await stillConnected(tx, row))) return null;

        const received = await receiveIn(tx, row.orgId, {
          integrationId,
          customerId,
          externalConversationId: message.threadId,
          externalId: message.messageId,
          content,
          quotedExternalId: message.quotedId,
          attachments,
          providerData: message.providerData,
          event: message.event ?? RECEIVED[row.provider]?.type,
          fromTeam: message.fromTeam,
          sentAt: message.sentAt,
          occurredAt: message.occurredAt,
        });

        await saved?.(tx, message);

        if (!received.changed) return null;

        changed.push(received.changed);
        await message.kept?.(tx, received.message);

        if (!message.forAgent || message.sentAt) return null;

        const { conversationId } = received.message;

        if (message.tapped && (await offeredHere(tx, conversationId, message.tapped))) return null;

        const context = await message.agentContext?.(tx, integrationId);

        return { message: received.message, context };
      }).catch(async (error: unknown) => {
        if (!refusedData(error)) throw error;

        // It would fail the same way every time, so it would hold back every message after it.
        logger.error(
          { err: error, accountId: row.id, messageId: message.messageId },
          'inbound message the inbox cannot store, skipped',
        );
        await withOrg(row.orgId, async (tx) => saved?.(tx, message));

        return null;
      });

      // Once it committed, and only the first time it arrives; history waits on no answer.
      if (asked) await submitToAgent(row.orgId, asked.message, customerId, asked.context);
    });
  } finally {
    if (changed.length > 0)
      await withOrg(row.orgId, (tx) => signalConversations(tx, row.orgId, changed));
  }
};

/**
 * Marks the thread's messages deleted, the customers' and the team's, once the provider reports
 * them gone. `messageIds` are the provider's; one the inbox doesn't have is skipped. It looks in
 * every channel the account serves, and in one it no longer brings messages to.
 */
export const deliverDeletions = (row: AccountRow, threadId: string, messageIds: string[]) =>
  withOrg(row.orgId, async (tx) => {
    if (!(await stillConnected(tx, row))) return;

    const found = await tx
      .select({
        id: messages.id,
        conversation: { id: conversations.id, customerId: conversations.customerId },
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
      .where(
        and(
          eq(integrations.accountId, row.id),
          eq(conversations.externalId, threadId),
          inArray(messages.externalId, messageIds),
        ),
      );

    // A thread is one conversation in each channel it came to, by its id.
    const threads = new Map(found.map(({ conversation }) => [conversation.id, conversation]));

    await inOrder([...threads.values()], async (conversation) => {
      const ids = found
        .filter((message) => message.conversation.id === conversation.id)
        .map(({ id }) => id);

      if ((await markDeleted(tx, conversation.id, ids)).length)
        await signalConversations(tx, row.orgId, [conversation]);
    });
  });

/**
 * Keeps each customer's reactions as the provider reports them: their set replaces what they had
 * on the message. One on a message or from a customer frontline doesn't have is skipped.
 */
export const deliverReactions = async (row: AccountRow, reactions: InboundReaction[]) => {
  if (!reactions.length) return;

  const integrationId = await integrationOf(row);

  if (!integrationId) return;

  await withOrg(row.orgId, async (tx) => {
    if (!(await stillConnected(tx, row))) return;

    // One transaction: the changes go one after another on its connection.
    const changed = await inOrder(reactions, async (reaction) => {
      const [found] = await tx
        .select({
          messageId: messages.id,
          conversationId: messages.conversationId,
          customerId: customerLinks.customerId,
        })
        .from(messages)
        .innerJoin(conversations, eq(conversations.id, messages.conversationId))
        .innerJoin(
          customerLinks,
          and(
            eq(customerLinks.source, row.provider),
            eq(customerLinks.externalId, reaction.author.externalId),
          ),
        )
        .where(
          and(
            eq(conversations.integrationId, integrationId),
            eq(conversations.externalId, reaction.threadId),
            eq(messages.externalId, reaction.messageId),
          ),
        );

      if (!found) return [];

      await tx
        .delete(messageReactions)
        .where(
          and(
            eq(messageReactions.messageId, found.messageId),
            eq(messageReactions.customerId, found.customerId),
          ),
        );

      if (reaction.emojis.length)
        await tx.insert(messageReactions).values(
          [...new Set(reaction.emojis)].map((emoji) => ({
            orgId: row.orgId,
            messageId: found.messageId,
            customerId: found.customerId,
            emoji,
          })),
        );

      return [found.conversationId];
    });

    await signalMembers(tx, row.orgId, changed.flat());
  });
};

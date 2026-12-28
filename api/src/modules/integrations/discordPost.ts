import type { CoreCall } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { Routes } from 'discord-api-types/v10';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withOrg } from '#/db/client.ts';
import { conversations, integrations } from '#/db/inbox.ts';
import { postMessage } from '../inbox/post.ts';
import { stepMessageId, stepOf } from './actions.ts';
import { markRefused } from './health.ts';
import { AccountRefused, type AccountRow } from './provider.ts';
import { ProviderRefused } from './providerApi.ts';
import { discord, rest, Sent } from './providers/discord.ts';
import { discordMessage } from './providers/discordBlocks.ts';
import { accountRow } from './store.ts';

/** An id copied from Discord, or nothing when core sends the field empty. */
const DiscordId = z.preprocess(
  (value) => value || undefined,
  z
    .string()
    .trim()
    .regex(/^\d{15,21}$/, "Copy the ID from Discord: it's a long number")
    .optional(),
);

const Place = z.object({
  input: z
    .object({ integrationId: z.string().min(1), channelId: DiscordId, userId: DiscordId })
    .refine(({ channelId, userId }) => Boolean(channelId) !== Boolean(userId), {
      message: 'Give a channel ID or a user ID, one of them',
    }),
});

/** Discord's nonce holds 25 characters. */
const NONCE = 25;

const botOf = (orgId: string, integrationId: string) =>
  withOrg(orgId, async (tx) => {
    const [found] = await tx
      .select({ accountId: integrations.accountId })
      .from(integrations)
      .where(and(eq(integrations.id, integrationId), eq(integrations.kind, 'discord')));

    if (!found?.accountId)
      throw new ORPCError('BAD_REQUEST', { message: 'Pick a connected Discord bot' });

    return accountRow(tx, found.accountId);
  });

/** Asks Discord as the bot. What it refuses fails the step with its reason; core retries the rest. */
const ask = (row: AccountRow, route: `/${string}`, body: unknown) =>
  rest(discord.open(row).account.secret.token, route, { method: 'POST', body }).catch(
    async (error: unknown) => {
      await markRefused(row, error);

      const final =
        error instanceof AccountRefused ||
        (error instanceof ProviderRefused && error.status < 500 && error.status !== 429);

      throw final ? new ORPCError('UNPROCESSABLE_CONTENT', { message: error.message }) : error;
    },
  );

/**
 * Runs the `DISCORD_POST` step: posts as the bot in the channel or thread, or in the person's
 * direct messages. Where the inbox has that conversation the message is a reply in it, sent like
 * any other; elsewhere it goes straight to Discord. A step core retries posts once: a reply has
 * its key as its id, and Discord returns the first message for a nonce it saw minutes ago.
 */
export const postOnDiscord = async (call: CoreCall, body: unknown, key: string) => {
  const { input, blocks } = stepOf(body);
  const place = Place.safeParse(body);

  if (!place.success) throw new ORPCError('BAD_REQUEST', { message: z.prettifyError(place.error) });

  const { integrationId, channelId, userId } = place.data.input;
  const row = await botOf(call.orgId, integrationId);

  const threadId =
    channelId ??
    z
      .object({ id: z.string() })
      .parse(await ask(row, Routes.userChannels(), { recipient_id: userId })).id;

  const id = stepMessageId(call.orgId, key);

  const reply = await withOrg(call.orgId, async (tx) => {
    const [conversation] = await tx
      .select({
        id: conversations.id,
        customerId: conversations.customerId,
        integrationId: conversations.integrationId,
      })
      .from(conversations)
      .where(
        and(eq(conversations.integrationId, integrationId), eq(conversations.externalId, threadId)),
      );

    if (!conversation) return null;

    const message = await postMessage(tx, call, conversation, {
      id,
      content: input.message,
      attachments: [],
      blocks,
      internal: false,
      mentionedUserIds: [],
      replyToId: null,
    });

    return { messageId: message.id, conversationId: conversation.id, content: message.content };
  });

  if (reply) return reply;

  const sent = Sent.parse(
    await ask(row, Routes.channelMessages(threadId), {
      ...discordMessage({ text: input.message, blocks }),
      nonce: id.slice(0, NONCE),
      enforce_nonce: true,
    }),
  );

  return { messageId: sent.id, conversationId: null, content: input.message };
};

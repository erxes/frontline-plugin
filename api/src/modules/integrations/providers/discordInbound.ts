import { MessageType } from 'discord-api-types/v10';
import { z } from 'zod';
import { downloadFile } from '#/modules/files.ts';
import type { InboundMessage } from '../provider.ts';
import type { Place } from './discordRooms.ts';

/** The parts of a Discord message the inbox reads, from the gateway or from REST. */
export const DiscordMessage = z.object({
  id: z.string(),
  channel_id: z.string(),
  guild_id: z.string().optional(),
  type: z.number(),
  timestamp: z.string(),
  author: z.object({
    id: z.string(),
    username: z.string(),
    global_name: z.string().nullish(),
    bot: z.boolean().optional(),
  }),
  content: z.string(),
  mentions: z.array(z.object({ id: z.string() })),
  attachments: z.array(
    z.object({ filename: z.string(), content_type: z.string().optional(), url: z.string() }),
  ),
  webhook_id: z.string().optional(),
});

export type DiscordMessage = z.infer<typeof DiscordMessage>;

/** The kinds of message a person writes; pins, joins, boosts and the like are left out. */
const WRITTEN = new Set<number>([MessageType.Default, MessageType.Reply]);

/**
 * A message as the inbox reads it: a direct message, one in a server that mentions the bot, with
 * the mention taken out, or any in a channel read in full. Without the Message Content intent
 * Discord sends the text and files of the first two only, so a message with neither is left out,
 * as is one from a bot or a webhook. A conversation is one channel or thread. An agent answers
 * what is meant for the bot, not each message of a channel.
 */
export const inboundOf = (
  botId: string,
  message: DiscordMessage,
  place: Place,
): InboundMessage | null => {
  const forBot = !place.server || message.mentions.some((user) => user.id === botId);
  const text = message.content.replaceAll(new RegExp(`<@!?${botId}>`, 'g'), '').trim();

  if (!forBot && !place.full) return null;

  if (!WRITTEN.has(message.type) || message.author.bot || message.webhook_id) return null;

  if (!text && message.attachments.length === 0) return null;

  return {
    threadId: message.channel_id,
    integrationId: place.integrationId,
    messageId: message.id,
    author: {
      externalId: message.author.id,
      name: message.author.global_name ?? message.author.username,
    },
    text,
    forAgent: forBot && Boolean(text),
    attachments: [],
    files: message.attachments.map((file) => ({
      name: file.filename,
      contentType: file.content_type ?? 'application/octet-stream',
      bytes: async () => (await downloadFile(file.url, 'Discord')).bytes(),
    })),
  };
};

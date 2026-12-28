import { ORPCError } from '@orpc/server';
import {
  type APIOverwrite,
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
  Routes,
} from 'discord-api-types/v10';
import pLimit from 'p-limit';
import { z } from 'zod';
import type { AccountRow } from '../provider.ts';
import { discord, rest } from './discord.ts';
import { readsContent } from './discordRooms.ts';

const Application = z.object({ flags: z.number().optional() });

/** A server the bot is in, with what its roles allow there before a channel's own rules. */
const Server = z.object({ id: z.string(), name: z.string(), permissions: z.string() });

const Overwrite = z.object({
  id: z.string(),
  type: z.enum(OverwriteType),
  allow: z.string(),
  deny: z.string(),
}) satisfies z.ZodType<APIOverwrite>;

const Channel = z.object({
  id: z.string(),
  type: z.number(),
  name: z.string().nullish(),
  position: z.number().default(0),
  parent_id: z.string().nullish(),
  permission_overwrites: z.array(Overwrite).default([]),
});

const Member = z.object({ roles: z.array(z.string()) });

/** The channels people write in. Their threads come with them. */
const TEXT = new Set<number>([ChannelType.GuildText, ChannelType.GuildAnnouncement]);

/** What the bot needs in a channel to read it and answer there, as Discord names each. */
export const NEEDS = [
  'ViewChannel',
  'ReadMessageHistory',
  'SendMessages',
  'SendMessagesInThreads',
] as const;

/** `base` after a channel's own rules: for everyone, then the bot's roles together, then the bot. */
const allowedIn = (
  base: bigint,
  overwrites: z.infer<typeof Overwrite>[],
  bot: { id: string; serverId: string; roles: string[] },
) => {
  const everyone = overwrites.filter((rule) => rule.id === bot.serverId);

  const roles = overwrites.filter(
    (rule) =>
      rule.type === OverwriteType.Role && rule.id !== bot.serverId && bot.roles.includes(rule.id),
  );

  const own = overwrites.filter((rule) => rule.type === OverwriteType.Member && rule.id === bot.id);

  return [everyone, roles, own].reduce((allowed, rules) => {
    const deny = rules.reduce((bits, rule) => bits | BigInt(rule.deny), 0n);
    const allow = rules.reduce((bits, rule) => bits | BigInt(rule.allow), 0n);

    return (allowed & ~deny) | allow;
  }, base);
};

/** What the bot lacks in a channel; one it can't see lacks the rest with it. */
const missingIn = (allowed: bigint, base: bigint) => {
  if (base & PermissionFlagsBits.Administrator) return [];

  const missing = NEEDS.filter((need) => !(allowed & PermissionFlagsBits[need]));

  return missing.includes('ViewChannel') ? (['ViewChannel'] as const).slice() : missing;
};

/** One server's text channels in the order Discord shows them, under their categories. */
const channelsIn = async (token: string, botId: string, server: z.infer<typeof Server>) => {
  const [listed, member] = await Promise.all([
    rest(token, Routes.guildChannels(server.id)),
    rest(token, Routes.guildMember(server.id, botId)),
  ]);

  const channels = z.array(Channel).parse(listed);
  const { roles } = Member.parse(member);
  const byId = new Map(channels.map((channel) => [channel.id, channel]));
  const base = BigInt(server.permissions);

  return channels
    .filter((channel) => TEXT.has(channel.type))
    .map((channel) => ({ ...channel, category: byId.get(channel.parent_id ?? '') }))
    .toSorted(
      (a, b) =>
        (a.category?.position ?? -1) - (b.category?.position ?? -1) || a.position - b.position,
    )
    .map((channel) => ({
      externalId: channel.id,
      name: channel.name ?? channel.id,
      categoryName: channel.category?.name ?? null,
      serverId: server.id,
      serverName: server.name,
      missing: missingIn(
        allowedIn(base, channel.permission_overwrites, { id: botId, serverId: server.id, roles }),
        base,
      ),
    }));
};

/** How many of the bot's servers Discord is asked about at once. */
const SERVERS_AT_ONCE = 4;

/** What Discord says of the bot now: its message content intent, its servers and their channels. */
export const askDiscord = async (row: AccountRow) => {
  const { token } = discord.open(row).account.secret;

  try {
    const [application, listed] = await Promise.all([
      rest(token, Routes.currentApplication()),
      rest(token, Routes.userGuilds()),
    ]);

    const servers = z.array(Server).parse(listed);
    const limit = pLimit(SERVERS_AT_ONCE);

    const channels = await Promise.all(
      servers.map((server) => limit(() => channelsIn(token, row.externalId, server))),
    );

    return {
      messageContent: readsContent(Application.parse(application).flags),
      servers: servers.map(({ id, name }) => ({ id, name })),
      channels: channels.flat(),
    };
  } catch (error) {
    throw new ORPCError('BAD_REQUEST', {
      message: error instanceof Error ? error.message : 'Discord failed',
      cause: error,
    });
  }
};

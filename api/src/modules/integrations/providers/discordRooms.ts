import { ApplicationFlags, ChannelType, Routes } from 'discord-api-types/v10';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias, union } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { withOrg } from '#/db/client.ts';
import { conversations, integrations } from '#/db/inbox.ts';
import { accountRooms } from '#/db/integrations.ts';
import { logger } from '#/logger.ts';
import type { AccountRow } from '../provider.ts';
import { rest } from './discord.ts';

const Channel = z.object({
  id: z.string(),
  type: z.number(),
  /** A direct message has neither a name nor a server. */
  name: z.string().nullish(),
  guild_id: z.string().optional(),
  parent_id: z.string().nullish(),
});

const Server = z.object({ name: z.string() });

const Threads = z.object({
  threads: z.array(z.object({ id: z.string(), name: z.string(), parent_id: z.string().nullish() })),
});

const Application = z.object({ flags: z.number().optional() });

const THREADS = new Set<number>([
  ChannelType.AnnouncementThread,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
]);

/** A bot verified by Discord has the first flag, one in under 100 servers the second. */
const READS_CONTENT =
  ApplicationFlags.GatewayMessageContent | ApplicationFlags.GatewayMessageContentLimited;

/**
 * Whether the bot's owner turned on the privileged Message Content intent, by its application's
 * flags. Discord closes the gateway for good on a bot that asks for the intent without it.
 */
export const readsContent = (flags = 0) => (flags & READS_CONTENT) !== 0;

/** `readsContent` as Discord says it now. A failure to ask counts as off until the next ask. */
export const mayReadContent = (row: AccountRow, token: string) =>
  rest(token, Routes.currentApplication())
    .then((answer) => readsContent(Application.parse(answer).flags))
    .catch((error: unknown) => {
      logger.warn({ err: error, accountId: row.id }, 'Discord application not read');

      return false;
    });

/** The channels an active integration of the bot reads in full. */
export const picksOf = (row: AccountRow) =>
  withOrg(row.orgId, (tx) =>
    tx
      .select({
        externalId: accountRooms.externalId,
        serverId: accountRooms.serverId,
        serverName: accountRooms.serverName,
        integrationId: integrations.id,
        loadedAt: accountRooms.loadedAt,
      })
      .from(accountRooms)
      .innerJoin(
        integrations,
        and(eq(integrations.id, accountRooms.integrationId), eq(integrations.isActive, true)),
      )
      .where(eq(accountRooms.accountId, row.id)),
  );

export type RoomPick = Awaited<ReturnType<typeof picksOf>>[number];

type Room = Pick<
  typeof accountRooms.$inferSelect,
  'externalId' | 'name' | 'parentId' | 'serverId' | 'serverName'
>;

/** Keeps the rooms under their names now. Whether one is picked stays as it was. */
const saveRooms = async (row: AccountRow, rooms: Room[]) => {
  if (!rooms.length) return;

  await withOrg(row.orgId, (tx) =>
    tx
      .insert(accountRooms)
      .values(rooms.map((room) => ({ ...room, orgId: row.orgId, accountId: row.id })))
      .onConflictDoUpdate({
        target: [accountRooms.orgId, accountRooms.accountId, accountRooms.externalId],
        set: {
          name: sql`excluded.name`,
          parentId: sql`excluded.parent_id`,
          serverName: sql`excluded.server_name`,
        },
      }),
  );
};

/** Renames a room the inbox knows, once Discord says it changed. */
export const renameRoom = (row: AccountRow, externalId: string, name: string) =>
  withOrg(row.orgId, (tx) =>
    tx
      .update(accountRooms)
      .set({ name })
      .where(and(eq(accountRooms.accountId, row.id), eq(accountRooms.externalId, externalId))),
  );

const Joined = z.object({
  id: z.string(),
  name: z.string(),
  channels: z.array(Channel),
  threads: z.array(Channel),
});

/**
 * Keeps the names of a server's channels and open threads the inbox has conversations in or
 * reads, as Discord sends them when a session starts.
 */
export const nameRooms = async (row: AccountRow, server: unknown) => {
  const joined = Joined.safeParse(server).data;

  // An outage leaves a server out until Discord sends it again.
  if (!joined) return;

  const threads = joined.threads.map((thread) => ({ ...thread, parentId: thread.parent_id }));
  const all = [...joined.channels.map((room) => ({ ...room, parentId: null })), ...threads];
  const ids = all.map((room) => room.id);

  if (!ids.length) return;

  const known = await withOrg(row.orgId, (tx) =>
    union(
      tx
        .select({ id: sql<string>`${conversations.externalId}`.as('id') })
        .from(conversations)
        .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
        .where(and(eq(integrations.accountId, row.id), inArray(conversations.externalId, ids))),
      tx
        .select({ id: sql<string>`${accountRooms.externalId}`.as('id') })
        .from(accountRooms)
        .where(and(eq(accountRooms.accountId, row.id), inArray(accountRooms.externalId, ids))),
    ),
  );

  const kept = new Set(known.map(({ id }) => id));

  for (const { id, parentId } of threads) if (parentId && kept.has(id)) kept.add(parentId);

  await saveRooms(
    row,
    all
      .filter((room) => kept.has(room.id))
      .map((room) => ({
        externalId: room.id,
        name: room.name ?? room.id,
        parentId: room.parentId ?? null,
        serverId: joined.id,
        serverName: joined.name,
      })),
  );
};

const channelOf = async (token: string, id: string) =>
  Channel.parse(await rest(token, Routes.channel(id)));

/**
 * Asks Discord what a channel is and keeps it, a thread with the channel it hangs under.
 * Resolves to whether it is in a server; a direct message is not kept.
 */
const learnRoom = async (row: AccountRow, token: string, id: string) => {
  const channel = await channelOf(token, id);
  const serverId = channel.guild_id;

  if (!serverId) return false;

  const parent =
    THREADS.has(channel.type) && channel.parent_id
      ? await channelOf(token, channel.parent_id)
      : null;

  const { name: serverName } = Server.parse(await rest(token, Routes.guild(serverId)));

  await saveRooms(
    row,
    [...(parent ? [parent] : []), channel].map((room) => ({
      externalId: room.id,
      name: room.name ?? room.id,
      parentId: room === channel ? (parent?.id ?? null) : null,
      serverId,
      serverName,
    })),
  );

  return true;
};

/** The threads open now under the picked channels of one server, kept as rooms. */
export const threadsUnder = async (row: AccountRow, token: string, picks: RoomPick[]) => {
  const [first] = picks;

  if (!first) return [];

  const parents = new Set(picks.map((pick) => pick.externalId));

  const { threads } = Threads.parse(await rest(token, Routes.guildActiveThreads(first.serverId)));

  const rooms = threads.flatMap(({ id, name, parent_id: parentId }) =>
    parentId && parents.has(parentId)
      ? [{ externalId: id, name, parentId, serverId: first.serverId, serverName: first.serverName }]
      : [],
  );

  await saveRooms(row, rooms);

  return rooms;
};

/** Where a message was written, and what the inbox takes there. */
export interface Place {
  /** In a server, where the inbox takes only messages that mention the bot unless `full`. */
  server: boolean;
  /** An integration reads the channel, or the one its thread hangs under, in full. */
  full: boolean;
  /** The integration that takes its messages, when it isn't the bot's oldest active one. */
  integrationId?: string;
}

const DIRECT: Place = { server: false, full: false };

/**
 * The place of a channel the inbox knows: its pick's integration takes it, else the one its
 * conversation is in, so a channel no longer picked goes on in the same conversation.
 */
const knownPlace = (row: AccountRow, externalId: string): Promise<Place | null> =>
  withOrg(row.orgId, async (tx) => {
    const picked = alias(accountRooms, 'picked');

    const [room] = await tx
      .select({ integrationId: integrations.id })
      .from(accountRooms)
      .leftJoin(
        picked,
        and(
          eq(picked.accountId, accountRooms.accountId),
          eq(
            picked.externalId,
            sql`coalesce(${accountRooms.parentId}, ${accountRooms.externalId})`,
          ),
        ),
      )
      .leftJoin(
        integrations,
        and(eq(integrations.id, picked.integrationId), eq(integrations.isActive, true)),
      )
      .where(and(eq(accountRooms.accountId, row.id), eq(accountRooms.externalId, externalId)));

    if (!room) return null;

    if (room.integrationId) return { server: true, full: true, integrationId: room.integrationId };

    const [begun] = await tx
      .select({ integrationId: conversations.integrationId })
      .from(conversations)
      .innerJoin(
        integrations,
        and(eq(integrations.id, conversations.integrationId), eq(integrations.isActive, true)),
      )
      .where(and(eq(integrations.accountId, row.id), eq(conversations.externalId, externalId)))
      .orderBy(desc(conversations.lastMessageAt))
      .limit(1);

    return { server: true, full: false, integrationId: begun?.integrationId };
  });

/** Where the channel `externalId` is, asking Discord about one the inbox doesn't know. */
export const placeOf = async (
  row: AccountRow,
  token: string,
  externalId: string,
): Promise<Place> => {
  const known = await knownPlace(row, externalId);

  if (known) return known;

  if (!(await learnRoom(row, token, externalId))) return DIRECT;

  return (await knownPlace(row, externalId)) ?? { server: true, full: false };
};

/** `placeOf` for a live message: without Discord's answer, a server's takes mentions only. */
export const livePlace = (
  row: AccountRow,
  token: string,
  message: { channel_id: string; guild_id?: string },
): Promise<Place> =>
  message.guild_id
    ? placeOf(row, token, message.channel_id).catch((error: unknown) => {
        logger.warn(
          { err: error, accountId: row.id, channelId: message.channel_id },
          'Discord channel not read',
        );

        return { server: true, full: false };
      })
    : Promise.resolve(DIRECT);

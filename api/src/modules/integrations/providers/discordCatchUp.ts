import { Routes } from 'discord-api-types/v10';
import { and, desc, eq, inArray, isNotNull, max, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { accountRooms } from '#/db/integrations.ts';
import { logger } from '#/logger.ts';
import { deliverInbound } from '../inbound.ts';
import { type AccountRow, inOrder } from '../provider.ts';
import { rest } from './discord.ts';
import { DiscordMessage, inboundOf } from './discordInbound.ts';
import { placeOf, type RoomPick, threadsUnder } from './discordRooms.ts';

/** How many of the bot's latest conversations a new gateway session catches up on. */
const CATCH_UP = 50;

/** Discord's most messages in one answer, and how many answers a channel is caught up by. */
const PAGE = 100;
const PAGES = 10;

/** Discord's ids count milliseconds from 2015 in their high bits, so a moment is an id too. */
const idAt = (at: Date) => String(BigInt(at.getTime() - 1_420_070_400_000) << 22n);

const kept = {
  channelId: conversations.externalId,
  // Snowflakes are numbers in text, so they compare padded.
  after: sql<string>`ltrim(max(lpad(${messages.externalId}, 20, '0')), '0')`,
};

/**
 * The channels of the bot's latest conversations and the ones of `channelIds` with a
 * conversation, each with the newest Discord message the inbox has there.
 */
const lastKept = (row: AccountRow, channelIds: string[]) =>
  withOrg(row.orgId, async (tx) => {
    const newest = (...where: Parameters<typeof and>) =>
      tx
        .select(kept)
        .from(conversations)
        .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
        .innerJoin(messages, eq(messages.conversationId, conversations.id))
        .where(
          and(
            eq(integrations.accountId, row.id),
            isNotNull(conversations.externalId),
            isNotNull(messages.externalId),
            ...where,
          ),
        )
        .groupBy(conversations.externalId);

    const latest = await newest()
      .orderBy(desc(max(messages.createdAt)))
      .limit(CATCH_UP);

    const named = channelIds.length
      ? await newest(inArray(conversations.externalId, channelIds))
      : [];

    return new Map(
      [...latest, ...named].flatMap(({ channelId, after }) =>
        channelId ? [[channelId, after] as const] : [],
      ),
    );
  });

/** A page of a channel's messages, oldest first. */
const pageOf = async (token: string, channelId: string, query: string) =>
  z
    .array(DiscordMessage)
    .parse(await rest(token, `${Routes.channelMessages(channelId)}?${query}&limit=${PAGE}`))
    .toReversed();

/** The channel's messages after the id `after`, oldest first, up to `PAGES` answers of them. */
const messagesAfter = async (
  token: string,
  channelId: string,
  after: string,
  pages = PAGES,
): Promise<DiscordMessage[]> => {
  const page = await pageOf(token, channelId, `after=${after}`);
  const last = page.at(-1);

  if (page.length < PAGE || !last) return page;

  if (pages === 1) {
    logger.warn({ channelId, from: last.id }, 'Discord channel too far behind to catch up');

    return page;
  }

  return [...page, ...(await messagesAfter(token, channelId, last.id, pages - 1))];
};

/** Reads one channel with `read`; one the bot can no longer read is logged and left out. */
const readChannel = <T>(
  row: AccountRow,
  channelId: string,
  read: () => Promise<T[]>,
): Promise<T[]> =>
  read().catch((error: unknown) => {
    logger.warn({ err: error, accountId: row.id, channelId }, 'Discord channel not caught up');

    return [];
  });

/** `picks` by their server, for what Discord answers a server at a time. */
const byServer = (picks: RoomPick[]) => [...Map.groupBy(picks, (pick) => pick.serverId).values()];

/**
 * Brings in what customers wrote while no gateway was open, since a new session doesn't replay
 * it: in the bot's latest conversations, and in each channel picked for the inbox and its open
 * threads, where one without a message yet starts from when its history was loaded. One channel
 * at a time; the inbox skips the messages it has.
 */
export const catchUp = async (row: AccountRow, token: string, picks: RoomPick[]) => {
  const loaded = picks.filter((pick) => pick.loadedAt !== null);

  const since = new Map(
    loaded.flatMap((pick) =>
      pick.loadedAt ? [[pick.externalId, idAt(pick.loadedAt)] as const] : [],
    ),
  );

  await inOrder(byServer(loaded), async (inServer) => {
    const threads = await threadsUnder(row, token, inServer).catch((error: unknown) => {
      logger.warn({ err: error, accountId: row.id }, 'Discord threads not caught up');

      return [];
    });

    for (const { externalId, parentId } of threads) {
      const after = since.get(parentId);

      if (after) since.set(externalId, after);
    }
  });

  const after = new Map([...since, ...(await lastKept(row, [...since.keys()]))]);

  await inOrder([...after], async ([channelId, id]) => {
    const missed = await readChannel(row, channelId, async () => {
      const written = await messagesAfter(token, channelId, id);

      if (!written.length) return [];

      const place = await placeOf(row, token, channelId);

      return written.flatMap((message) => inboundOf(row.externalId, message, place) ?? []);
    });

    await deliverInbound(row, missed);
  });
};

/**
 * Loads the latest messages of a channel just picked and of its open threads, as history: each
 * is kept at the time it was sent, and nothing is announced or answered for it. A channel Discord
 * refuses stays to load, so a later run brings it in once the bot may read it.
 */
const loadRoom = async (row: AccountRow, token: string, pick: RoomPick) => {
  const { externalId, integrationId } = pick;
  const latest = await pageOf(token, externalId, '');
  const threads = await threadsUnder(row, token, [pick]);

  const pages = await inOrder(threads, (thread) =>
    readChannel(row, thread.externalId, () => pageOf(token, thread.externalId, '')),
  );

  const place = { server: true, full: true, integrationId };

  await deliverInbound(
    row,
    [...latest, ...pages.flat()].flatMap((message) => {
      const inbound = inboundOf(row.externalId, message, place);

      return inbound ? { ...inbound, sentAt: new Date(message.timestamp) } : [];
    }),
  );

  await withOrg(row.orgId, (tx) =>
    tx
      .update(accountRooms)
      .set({ loadedAt: sql`now()` })
      .where(
        and(
          eq(accountRooms.accountId, row.id),
          eq(accountRooms.externalId, externalId),
          eq(accountRooms.integrationId, integrationId),
        ),
      ),
  );
};

/** The bots whose picked channels are loading here, so two runs don't load them at once. */
const loading = new Set<string>();

/** Loads the history of each channel picked since the last run, one at a time. */
export const loadPicked = async (row: AccountRow, token: string, picks: RoomPick[]) => {
  const waiting = picks.filter((pick) => pick.loadedAt === null);

  if (!waiting.length || loading.has(row.id)) return;

  loading.add(row.id);

  await inOrder(waiting, (pick) =>
    loadRoom(row, token, pick).catch((error: unknown) => {
      logger.warn(
        { err: error, accountId: row.id, channelId: pick.externalId },
        'Discord channel history not loaded',
      );
    }),
  ).finally(() => loading.delete(row.id));
};

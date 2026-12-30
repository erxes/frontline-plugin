import { randomUUID } from 'node:crypto';
import type { PluginJobDelivery } from '@erxes/core-contract';
import { DiscordAPIError, REST } from '@discordjs/rest';
import { WebSocketManager, WebSocketShardEvents } from '@discordjs/ws';
import {
  GatewayCloseCodes,
  GatewayDispatchEvents,
  type GatewayDispatchPayload,
  GatewayIntentBits,
} from 'discord-api-types/v10';
import { and, eq, or, sql } from 'drizzle-orm';
import { withOrg } from '#/db/client.ts';
import { connectedAccount, currentConnection, integrationAccounts } from '#/db/integrations.ts';
import { logger } from '#/logger.ts';
import { recordCheck } from '../health.ts';
import { deliverInbound } from '../inbound.ts';
import type { AccountRow } from '../provider.ts';
import { discord } from './discord.ts';
import { catchUp, loadPicked } from './discordCatchUp.ts';
import { inboundOf } from './discordInbound.ts';
import {
  livePlace,
  mayReadContent,
  nameRooms,
  picksOf,
  renameRoom,
  type RoomPick,
} from './discordRooms.ts';

/** Discord's intents are bit flags, so their union is a number the enum type doesn't name. */
const isIntents = (value: number): value is GatewayIntentBits => Number.isInteger(value);

/**
 * Channels and threads as they are renamed, server messages and direct messages. Without the
 * privileged message content intent Discord still sends the text of a direct message and of a
 * message that mentions the bot. With `content` it sends the text of every message, for the
 * channels picked for the inbox.
 */
const intentsFor = (content: boolean) => {
  const bits =
    GatewayIntentBits.Guilds |
    GatewayIntentBits.GuildMessages |
    GatewayIntentBits.DirectMessages |
    (content ? GatewayIntentBits.MessageContent : 0);

  return isIntents(bits) ? bits : 0;
};

const REFUSED_TOKEN = 'Discord refused the bot token: connect the bot again';

/** Closes Discord won't come back from: the bot has to be connected again, or the code fixed. */
const FATAL: Partial<Record<number, string>> = {
  [GatewayCloseCodes.AuthenticationFailed]: REFUSED_TOKEN,
  [GatewayCloseCodes.InvalidIntents]: 'Discord refused the intents frontline asked for',
  [GatewayCloseCodes.DisallowedIntents]: 'Discord refused the intents frontline asked for',
  [GatewayCloseCodes.InvalidAPIVersion]: 'Discord no longer takes this gateway version',
  [GatewayCloseCodes.ShardingRequired]: 'The bot is in too many servers for one gateway',
};

/** The close for an intent the bot's owner hasn't turned on. */
const INTENT_REFUSED: number = GatewayCloseCodes.DisallowedIntents;

/** This replica, as the holder its leases name. */
const REPLICA = randomUUID();

/** How often this replica renews its leases, and how long one lasts without a renewal. */
const RENEW_MS = 60_000;
const LEASE = sql`interval '3 minutes'`;

/** A bot's open gateway, with the bot's latest row. */
interface Open {
  row: AccountRow;
  manager: WebSocketManager;
  /** Whether the gateway asked for the message content intent. */
  content: boolean;
}

/** The bots this replica keeps a gateway open for, by account id. */
const held = new Map<string, Open>();

/**
 * Until when a bot goes without the message content intent, by account id: Discord refused it
 * although the application's flags allow it, and a bot may only open so many gateways a day.
 */
const withheld = new Map<string, number>();
const WITHHELD_MS = 60 * 60_000;

/**
 * Whether the bot's gateway should ask for the message content intent: a channel is picked and
 * the bot's owner turned the intent on, which a gateway open with it has shown already.
 */
const wantsContent = async (row: AccountRow, token: string, picks: RoomPick[], open?: Open) =>
  picks.length > 0 &&
  (open?.content === true ||
    ((withheld.get(row.id) ?? 0) < Date.now() && (await mayReadContent(row, token))));

/** The bots this replica is opening a gateway for. */
const opening = new Set<string>();

const gateway = sql`${integrationAccounts.syncState}->'gateway'`;

/**
 * Takes or renews the bot's lease for this replica, in its sync state, unless another replica
 * holds one that hasn't run out. Resolves to whether this replica holds it now.
 */
const lease = async (row: AccountRow) => {
  const taken = await withOrg(row.orgId, (tx) =>
    tx
      .update(integrationAccounts)
      .set({
        syncState: sql`${integrationAccounts.syncState} || jsonb_build_object('gateway', jsonb_build_object('holder', ${REPLICA}::text, 'until', now() + ${LEASE}))`,
      })
      .where(
        and(
          currentConnection(row),
          or(
            sql`${gateway} is null`,
            sql`${gateway}->>'holder' = ${REPLICA}`,
            sql`(${gateway}->>'until')::timestamptz < now()`,
          ),
        ),
      )
      .returning({ id: integrationAccounts.id }),
  );

  return taken.length > 0;
};

/** Closes the bot's gateway and gives its lease back, unless another replica took it since. */
const letGo = async (row: AccountRow) => {
  const open = held.get(row.id);

  held.delete(row.id);
  await open?.manager.destroy();
  await withOrg(row.orgId, (tx) =>
    tx
      .update(integrationAccounts)
      .set({ syncState: sql`${integrationAccounts.syncState} - 'gateway'` })
      .where(and(currentConnection(row), sql`${gateway}->>'holder' = ${REPLICA}`)),
  );
};

/** Closes the bot's gateway for good and marks the account broken with why. */
const refused = async (row: AccountRow, why: string) => {
  logger.warn({ accountId: row.id, why }, 'Discord refused the bot');
  await letGo(row);
  await recordCheck(row, why);
};

/**
 * Renews this replica's leases and follows what members picked since; a bot whose lease it lost,
 * or that was removed, is let go.
 */
const renew = async () => {
  await Promise.all(
    [...held.values()].map(async ({ row }) => {
      if (await lease(row)) await followPicks(row);
      else await letGo(row);
    }),
  ).catch((error: unknown) => {
    logger.error({ err: error }, 'Discord leases not renewed');
  });
};

let renewing: NodeJS.Timeout | null = null;

const tokenOf = (row: AccountRow) => discord.open(row).account.secret.token;

/**
 * What a gateway sent, if it is still the bot's: a message for the bot or in a channel picked for
 * the inbox goes there, and a renamed channel or thread is renamed.
 */
const received = async (manager: WebSocketManager, payload: GatewayDispatchPayload) => {
  const open = [...held.values()].find((entry) => entry.manager === manager);

  if (!open) return;

  const { row, content } = open;

  if (payload.t === GatewayDispatchEvents.Ready) {
    const picks = content ? await picksOf(row) : [];

    await catchUp(row, tokenOf(row), picks);
    await loadPicked(row, tokenOf(row), picks);
  }

  if (payload.t === GatewayDispatchEvents.GuildCreate) await nameRooms(row, payload.d);

  if (
    (payload.t === GatewayDispatchEvents.ChannelUpdate ||
      payload.t === GatewayDispatchEvents.ThreadUpdate) &&
    payload.d.name
  )
    await renameRoom(row, payload.d.id, payload.d.name);

  if (payload.t !== GatewayDispatchEvents.MessageCreate) return;

  // What no place would take needs no look at where it was written.
  if (!inboundOf(row.externalId, payload.d, { server: true, full: true })) return;

  const place = await livePlace(row, tokenOf(row), payload.d);
  const message = inboundOf(row.externalId, payload.d, place);

  if (message) await deliverInbound(row, [message]);
};

/**
 * A close Discord won't come back from, on the bot's current gateway, marks it broken, unless it
 * refused only the message content intent: the bot then goes on without for a while.
 */
const closed = async (manager: WebSocketManager, code: number) => {
  const open = [...held.values()].find((entry) => entry.manager === manager);
  const why = FATAL[code];

  if (!open || !why) return;

  if (code !== INTENT_REFUSED || !open.content) return refused(open.row, why);

  const { row } = open;

  logger.warn({ accountId: row.id }, 'Discord refused the message content intent');
  await letGo(row);

  // An owner who turned it off shows in the flags, which the next gateway reads again.
  if (await mayReadContent(row, tokenOf(row))) withheld.set(row.id, Date.now() + WITHHELD_MS);

  await hold(row);
};

/** Opens the bot's gateway on this replica once it holds the bot's lease. */
const openGateway = async (row: AccountRow) => {
  if (!(await lease(row))) return;

  const token = tokenOf(row);
  const content = await wantsContent(row, token, await picksOf(row));

  const manager = new WebSocketManager({
    token,
    intents: intentsFor(content),
    rest: new REST().setToken(token),
  });

  held.set(row.id, { row, manager, content });
  renewing ??= setInterval(() => void renew(), RENEW_MS).unref();

  manager.on(WebSocketShardEvents.Dispatch, (payload) => {
    received(manager, payload).catch((error: unknown) => {
      logger.error({ err: error, accountId: row.id }, 'Discord message not delivered');
    });
  });

  manager.on(WebSocketShardEvents.Closed, (code) => {
    closed(manager, code).catch((error: unknown) => {
      logger.error({ err: error, accountId: row.id }, 'Discord gateway not let go');
    });
  });

  // The library reports a close it won't come back from here too; without a listener the
  // emit would throw and take the process down.
  manager.on(WebSocketShardEvents.Error, (error) => {
    logger.warn({ err: error, accountId: row.id }, 'Discord gateway failed');
  });

  await manager.connect().catch(async (error: unknown) => {
    // Discord asks for the token before the socket opens; a refused one won't pass next minute.
    if (error instanceof DiscordAPIError && error.status === 401)
      return refused(row, REFUSED_TOKEN);

    await letGo(row);
    throw error;
  });
};

/** Opens the bot's gateway here unless this replica has it open or is opening it. */
const hold = async (row: AccountRow) => {
  if (held.has(row.id) || opening.has(row.id)) return;

  opening.add(row.id);

  try {
    await openGateway(row);
  } finally {
    opening.delete(row.id);
  }
};

/**
 * Brings the bot's gateway here in line with the channels picked: it opens again with or without
 * the message content intent, or loads the history of a channel picked since.
 */
const followPicks = async (row: AccountRow) => {
  const open = held.get(row.id);

  if (!open) return;

  const token = tokenOf(row);
  const picks = await picksOf(row);
  const content = await wantsContent(row, token, picks, open);

  // Another run may have opened it again meanwhile.
  if (held.get(row.id)?.manager !== open.manager) return;

  if (content !== open.content) {
    await letGo(row);
    await hold(row);
  } else if (content) void loadPicked(row, token, picks);
};

/**
 * Brings this replica's gateway for the bot up to date with its row: a bot that broke or was
 * connected again with another token is let go, and the rest carry the new row.
 */
const refresh = async (row: AccountRow) => {
  const open = held.get(row.id);

  if (!open) return;

  if (row.status !== 'healthy' || row.secret !== open.row.secret) return letGo(open.row);

  held.set(row.id, { ...open, row });
  await followPicks(row);
};

/**
 * Opens a gateway for each of the organisation's healthy Discord bots whose lease no replica
 * holds, and closes the ones this replica holds for bots that were removed, broke or got a new
 * token. A broken bot opens again once a repair or a new connect marks it healthy. The replica
 * that holds a lease renews it itself, since core may run this job on any replica.
 */
export const keepDiscordGateways = async (job: PluginJobDelivery) => {
  const rows = await withOrg(job.orgId, (tx) =>
    tx
      .select()
      .from(integrationAccounts)
      .where(and(connectedAccount, eq(integrationAccounts.provider, 'discord'))),
  );

  const ids = new Set(rows.map(({ id }) => id));

  await Promise.all([
    ...[...held.values()]
      .filter(({ row }) => row.orgId === job.orgId && !ids.has(row.id))
      .map(({ row }) => letGo(row)),
    ...rows.map(refresh),
  ]);

  await Promise.all(
    rows
      .filter((row) => row.status === 'healthy')
      .map((row) =>
        hold(row).catch((error: unknown) => {
          logger.error({ err: error, accountId: row.id }, 'Discord gateway did not open');
        }),
      ),
  );
};

/** Closes every gateway this replica holds and gives their leases back, when it stops. */
export const stopDiscordGateways = async () => {
  if (renewing) clearInterval(renewing);

  renewing = null;
  await Promise.all([...held.values()].map(({ row }) => letGo(row)));
};

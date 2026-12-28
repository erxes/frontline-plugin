import { enqueueJob } from '@erxes/plugin-sdk';
import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, eq, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { JOBS } from '#/core.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, integrations } from '#/db/inbox.ts';
import { accountRooms } from '#/db/integrations.ts';
import { reads, readsWithCore, writesWithCore } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { integrationFor } from '../../inbox/integrations.ts';
import { signalMembers } from '../../inbox/shared.ts';
import type { AccountRow } from '../provider.ts';
import { accountRow, activeIntegrationOf } from '../store.ts';
import { askDiscord, NEEDS } from './discordServers.ts';

const discordRow = async (tx: Tx, id: string) => {
  const row = await accountRow(tx, id);

  if (row.provider !== 'discord')
    throw new ORPCError('NOT_FOUND', { message: 'No such Discord bot' });

  return row;
};

/** The bot's servers and channels, for picking the ones the inbox reads in full. */
const channels = readsWithCore(
  PERMISSIONS.integrationManage,
  z.object({ accountId: z.string() }),
  async (member, { accountId }) =>
    askDiscord(await withOrg(member.orgId, (tx) => discordRow(tx, accountId))),
)
  .route({
    summary:
      "List a Discord bot's servers and text channels, what it may not do in each, and if its Message Content intent is on",
  })
  .output(
    z.object({
      messageContent: z.boolean(),
      servers: z.array(z.object({ id: z.string(), name: z.string() })),
      channels: z.array(
        createSelectSchema(accountRooms)
          .pick({ externalId: true, name: true, serverId: true, serverName: true })
          .extend({ categoryName: z.string().nullable(), missing: z.array(z.enum(NEEDS)) }),
      ),
    }),
  )
  .handler(({ context: { fromCore } }) => fromCore);

const Settings = z.object({
  /** Whether an active integration takes the bot's conversations; without one they are dropped. */
  inChannel: z.boolean(),
  /** The Discord channels read in full, each with the integration that takes it. */
  picks: z.array(
    createSelectSchema(accountRooms)
      .pick({ externalId: true, name: true, serverName: true })
      .extend({ integrationId: z.string() }),
  ),
});

const settingsOf = async (tx: Tx, row: AccountRow) => ({
  inChannel: (await activeIntegrationOf(tx, row)) !== undefined,
  picks: await tx
    .select({
      externalId: accountRooms.externalId,
      name: accountRooms.name,
      serverName: accountRooms.serverName,
      integrationId: integrations.id,
    })
    .from(accountRooms)
    .innerJoin(
      integrations,
      and(eq(integrations.id, accountRooms.integrationId), eq(integrations.isActive, true)),
    )
    .where(eq(accountRooms.accountId, row.id))
    .orderBy(accountRooms.serverName, accountRooms.name),
});

const settings = reads(PERMISSIONS.integrationManage)
  .route({
    summary: 'Get whether a Discord bot is in a channel, and the Discord channels it reads in full',
  })
  .input(z.object({ accountId: z.string() }))
  .output(Settings)
  .handler(async ({ input, context: { tx } }) =>
    settingsOf(tx, await discordRow(tx, input.accountId)),
  );

const SetChannels = z.object({
  integrationId: z.string(),
  /** Every Discord channel the integration reads in full; the ones left out stop. */
  externalIds: z
    .array(z.string())
    .max(500)
    .transform((ids) => [...new Set(ids)]),
});

/** The integration and its bot, once the member is shown to be its channel's admin. */
const botOf = async (tx: Tx, member: PluginMember, integrationId: string) => {
  const integration = await integrationFor(tx, member, integrationId);

  return {
    channelId: integration.channelId,
    row: await discordRow(tx, integration.accountId ?? ''),
  };
};

/** The Discord channels asked for that the integration doesn't read yet, as Discord names them. */
const newlyPicked = async (member: PluginMember, input: z.output<typeof SetChannels>) => {
  const { row, had } = await withOrg(member.orgId, async (tx) => {
    const bot = await botOf(tx, member, input.integrationId);

    const rooms = await tx
      .select({ externalId: accountRooms.externalId })
      .from(accountRooms)
      .where(eq(accountRooms.integrationId, input.integrationId));

    return { row: bot.row, had: new Set(rooms.map((room) => room.externalId)) };
  });

  const added = new Set(input.externalIds.filter((id) => !had.has(id)));

  if (!added.size) return [];

  const found = (await askDiscord(row)).channels.filter((channel) => added.has(channel.externalId));

  if (found.length < added.size)
    throw new ORPCError('BAD_REQUEST', { message: 'The bot is no longer in that Discord channel' });

  return found.map(({ externalId, name, serverId, serverName }) => ({
    externalId,
    name,
    serverId,
    serverName,
  }));
};

/**
 * Moves the bot's conversations in the integration's picked channels and their threads to it, so
 * each channel stays one conversation. One the integration has already stays where it is.
 */
const moveConversations = async (
  tx: Tx,
  row: AccountRow,
  to: { integrationId: string; channelId: string },
) => {
  const there = alias(conversations, 'there');

  const moved = await tx
    .update(conversations)
    .set({ integrationId: to.integrationId, channelId: to.channelId })
    .where(
      and(
        ne(conversations.integrationId, to.integrationId),
        inArray(
          conversations.integrationId,
          tx
            .select({ id: integrations.id })
            .from(integrations)
            .where(eq(integrations.accountId, row.id)),
        ),
        inArray(
          conversations.externalId,
          tx
            .select({ externalId: accountRooms.externalId })
            .from(accountRooms)
            .where(
              and(
                eq(accountRooms.accountId, row.id),
                sql`coalesce(${accountRooms.parentId}, ${accountRooms.externalId}) in (
                  select picked.external_id from ${accountRooms} picked
                  where picked.integration_id = ${to.integrationId})`,
              ),
            ),
        ),
        sql`not exists (${tx
          .select({ id: there.id })
          .from(there)
          .where(
            and(
              eq(there.integrationId, to.integrationId),
              eq(there.externalId, conversations.externalId),
            ),
          )})`,
      ),
    )
    .returning({ id: conversations.id });

  if (moved.length)
    await signalMembers(
      tx,
      row.orgId,
      moved.map(({ id }) => id),
    );
};

/**
 * Sets the Discord channels one of the bot's integrations reads in full, their threads with
 * them. A Discord channel goes to one integration. The gateway job then asks Discord for the
 * text of every message, if the bot's owner allows it, and loads each new channel's history.
 */
const setChannels = writesWithCore(PERMISSIONS.integrationManage, SetChannels, newlyPicked)
  .route({
    summary: 'Set the Discord channels an integration reads in full, with their threads',
  })
  .output(Settings)
  .handler(async ({ input, context: { tx, member, fromCore: added } }) => {
    const { integrationId, externalIds } = input;
    const { row, channelId } = await botOf(tx, member, integrationId);

    await tx
      .update(accountRooms)
      .set({ integrationId: null, loadedAt: null })
      .where(
        and(
          eq(accountRooms.integrationId, integrationId),
          notInArray(accountRooms.externalId, externalIds),
        ),
      );

    if (added.length) {
      const taken = await tx
        .insert(accountRooms)
        .values(
          added.map((room) => ({ ...room, integrationId, orgId: member.orgId, accountId: row.id })),
        )
        .onConflictDoUpdate({
          target: [accountRooms.orgId, accountRooms.accountId, accountRooms.externalId],
          set: {
            name: sql`excluded.name`,
            serverName: sql`excluded.server_name`,
            integrationId,
            loadedAt: null,
          },
          // An archived integration takes nothing, so its channels are free.
          setWhere: or(
            isNull(accountRooms.integrationId),
            eq(accountRooms.integrationId, integrationId),
            sql`exists (select 1 from ${integrations}
              where ${integrations.id} = ${accountRooms.integrationId} and not ${integrations.isActive})`,
          ),
        })
        .returning({ externalId: accountRooms.externalId });

      if (taken.length < added.length)
        throw new ORPCError('CONFLICT', {
          message: 'Another channel already reads that Discord channel',
        });

      await moveConversations(tx, row, { integrationId, channelId });
    }

    await enqueueJob(tx, { orgId: member.orgId, name: JOBS.discordGateway.name, payload: {} });

    return settingsOf(tx, row);
  });

export const discordChannelProcedures = { channels, settings, setChannels };

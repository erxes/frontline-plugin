import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { conversations, integrations } from '#/db/inbox.ts';
import { accountRooms } from '#/db/integrations.ts';
import { reads } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { INBOX_SCOPE, visibleIntegrations } from './shownIn.ts';

/** The room a thread's room hangs under. */
export const parentRooms = alias(accountRooms, 'frontline_parent_rooms');

/**
 * A conversation's room at the provider, such as a Discord channel or thread; the query joins
 * its integration.
 */
export const roomOfConversation = and(
  eq(accountRooms.accountId, integrations.accountId),
  eq(accountRooms.externalId, conversations.externalId),
);

export const parentOfRoom = and(
  eq(parentRooms.accountId, accountRooms.accountId),
  eq(parentRooms.externalId, accountRooms.parentId),
);

/** The conversation's room and the one its thread hangs under, so a channel finds its threads. */
export const roomIdsOf = sql<string[]>`array(
  select unnest(array_remove(array[${accountRooms.externalId}, ${accountRooms.parentId}], null))
  from ${accountRooms} where ${roomOfConversation}
)`;

/**
 * The rooms, without their threads, that conversations in the caller's inbox come from, for the
 * filter bar. Two bots in one room give it once.
 */
const rooms = reads(PERMISSIONS.inboxView)
  .route({
    summary: 'List the shared rooms, such as Discord channels, your conversations come from',
  })
  .output(
    z.array(
      createSelectSchema(accountRooms).pick({ externalId: true, name: true, serverName: true }),
    ),
  )
  .handler(({ context: { tx, member } }) => {
    const top = {
      externalId: sql<string>`coalesce(${parentRooms.externalId}, ${accountRooms.externalId})`,
      name: sql<string>`coalesce(${parentRooms.name}, ${accountRooms.name})`,
    };

    return tx
      .selectDistinctOn([accountRooms.serverName, top.name, top.externalId], {
        ...top,
        serverName: accountRooms.serverName,
      })
      .from(conversations)
      .innerJoin(
        visibleIntegrations(member, INBOX_SCOPE),
        eq(integrations.id, conversations.integrationId),
      )
      .innerJoin(accountRooms, roomOfConversation)
      .leftJoin(parentRooms, parentOfRoom)
      .orderBy(accountRooms.serverName, top.name, top.externalId);
  });

export const roomProcedures = { rooms };

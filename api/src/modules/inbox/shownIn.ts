import type { PluginMember } from '@erxes/plugin-sdk';
import { and, type Column, eq, exists, isNull, notInArray, or, type SQL, sql } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import { conversations, integrations } from '#/db/inbox.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { channelMembers, channels } from '#/db/schema.ts';
import { managesAll } from '../channels/access.ts';
import { ROUTES_ITSELF } from '../integrations/routing.ts';

/** Native integrations have no account. A disconnected provider keeps its integration for history. */
const connected = (lock: SQL) => sql<boolean>`(${integrations.accountId} is null or exists (
  select 1 from ${integrationAccounts}
  where ${integrationAccounts.id} = ${integrations.accountId} and ${connectedAccount}
  ${lock}
))`;

export const integrationConnected = connected(sql``);

/** Hold the account through a change of bot ownership, so disconnect waits for it. */
export const holdConnection = connected(sql`for share`);

// A select built inside `sql` names its fields by their keys, so the ones here write their own.
const SHOWN = 'frontline_shown_integrations';
const HOME = 'frontline_home_integrations';

/** `integrations` under their own names, so these read it beside a query that joins it. */
const shown = alias(integrations, SHOWN);
const home = alias(integrations, HOME);
const shownChannels = alias(channels, 'frontline_shown_channels');
const shownMembers = alias(channelMembers, 'frontline_shown_members');

type Integrations = typeof integrations | typeof shown;

/**
 * Whether the integration `by` shows the conversations of the integration `integrationId`: it is
 * that integration, or an active one of the same connected account in another channel, unless
 * that account routes each conversation itself.
 */
export const carries = (
  by: Integrations,
  integrationId: Column | SQL | string = conversations.integrationId,
) =>
  or(
    eq(by.id, integrationId),
    and(
      eq(by.isActive, true),
      notInArray(by.kind, [...ROUTES_ITSELF]),
      eq(
        by.accountId,
        sql`(select ${home.accountId} from ${integrations} ${sql.identifier(HOME)}
          where ${eq(home.id, integrationId)})`,
      ),
    ),
  );

/** The ids of the channels a conversation shows in, for the filter bar. */
export const channelIdsOf = sql<string[]>`array(
  select distinct ${shown.channelId} from ${integrations} ${sql.identifier(SHOWN)}
  where ${carries(shown)}
)`;

/** Whether the conversation shows in the channel `channelId`. */
export const shownIn = (channelId: Column | string) =>
  exists(
    new QueryBuilder()
      .select({ id: shown.id })
      .from(shown)
      .where(and(eq(shown.channelId, channelId), carries(shown))),
  );

/**
 * Whether `member` sees the conversation: it shows in a channel of theirs, or in any channel for
 * one who manages them all, but never through someone else's personal inbox.
 */
export const conversationSeenBy = (member: PluginMember, channelId?: string) => {
  const through = new QueryBuilder()
    .select({ id: shown.id })
    .from(shown)
    .innerJoin(shownChannels, eq(shownChannels.id, shown.channelId))
    .$dynamic();

  const theirs = managesAll(member)
    ? through
    : through.innerJoin(
        shownMembers,
        and(eq(shownMembers.channelId, shown.channelId), eq(shownMembers.userId, member.userId)),
      );

  return exists(
    theirs.where(
      and(
        carries(shown),
        channelId ? eq(shown.channelId, channelId) : undefined,
        or(isNull(shownChannels.ownerId), eq(shownChannels.ownerId, member.userId)),
      ),
    ),
  );
};

import type { PluginMember } from '@erxes/plugin-sdk';
import {
  and,
  eq,
  getTableName,
  inArray,
  isNull,
  not,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import { conversations, integrations } from '#/db/inbox.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { channelMembers, channels } from '#/db/schema.ts';
import { managesAll } from '../channels/access.ts';
import { picksRooms, ROUTES_ITSELF } from '../integrations/routing.ts';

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
export const carries = (by: Integrations, integrationId: string | typeof home.id) =>
  or(
    eq(by.id, integrationId),
    and(
      eq(by.isActive, true),
      notInArray(by.kind, [...ROUTES_ITSELF]),
      not(picksRooms(by)),
      eq(
        by.accountId,
        typeof integrationId === 'string'
          ? sql`(select ${home.accountId} from ${integrations} ${sql.identifier(HOME)}
          where ${eq(home.id, integrationId)})`
          : home.accountId,
      ),
    ),
  );

/**
 * The inbox lists only the channels a member belongs to, and their personal inbox, whatever their
 * role, as the old inbox did. One who manages every channel still sees them all in settings and
 * reports, and opens any conversation by its link.
 */
export const INBOX_SCOPE = { ownOnly: true };

/**
 * One row per home integration. Shared accounts count once, with only the channels the caller
 * sees: every channel for one who manages them all, unless `ownOnly` asks for their own.
 */
export const visibleIntegrations = (member: PluginMember, { ownOnly = false } = {}) => {
  const through = new QueryBuilder()
    .select({
      id: home.id,
      name: home.name,
      kind: home.kind,
      agentId: home.agentId,
      agentMode: home.agentMode,
      accountId: home.accountId,
      channelIds: sql<string[]>`array_agg(distinct ${shown.channelId})`.as('visible_channels'),
    })
    .from(home)
    .innerJoin(shown, carries(shown, home.id))
    .innerJoin(shownChannels, eq(shownChannels.id, shown.channelId))
    .$dynamic();

  const theirs =
    managesAll(member) && !ownOnly
      ? through
      : through.innerJoin(
          shownMembers,
          and(eq(shownMembers.channelId, shown.channelId), eq(shownMembers.userId, member.userId)),
        );

  return theirs
    .where(or(isNull(shownChannels.ownerId), eq(shownChannels.ownerId, member.userId)))
    .groupBy(home.id)
    .as(getTableName(integrations));
};

/** For queries that don't already join the permitted integrations. */
export const conversationSeenBy = (member: PluginMember) => {
  const visible = visibleIntegrations(member);

  return inArray(
    conversations.integrationId,
    new QueryBuilder().select({ id: visible.id }).from(visible),
  );
};

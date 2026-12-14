import type { PluginMember } from '@erxes/plugin-sdk';
import { and, eq, getTableName, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import { conversations, integrations } from '#/db/inbox.ts';
import { channelMembers, channels } from '#/db/schema.ts';
import { managesAll } from '../channels/access.ts';
import { ROUTES_ITSELF } from '../integrations/routing.ts';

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
      eq(
        by.accountId,
        typeof integrationId === 'string'
          ? sql`(select ${home.accountId} from ${integrations} ${sql.identifier(HOME)}
          where ${eq(home.id, integrationId)})`
          : home.accountId,
      ),
    ),
  );

/** One row per home integration. Shared accounts count once, with only the channels the caller sees. */
export const visibleIntegrations = (member: PluginMember) => {
  const through = new QueryBuilder()
    .select({
      id: home.id,
      name: home.name,
      kind: home.kind,
      agentId: home.agentId,
      channelIds: sql<string[]>`array_agg(distinct ${shown.channelId})`.as('visible_channels'),
    })
    .from(home)
    .innerJoin(shown, carries(shown, home.id))
    .innerJoin(shownChannels, eq(shownChannels.id, shown.channelId))
    .$dynamic();

  const theirs = managesAll(member)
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

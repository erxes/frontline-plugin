import type { PluginMember } from '@erxes/plugin-sdk';
import { and, asc, count, eq, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '#/db/client.ts';
import { conversations, integrations } from '#/db/inbox.ts';
import { channelMembers } from '#/db/schema.ts';
import { membership, seenBy } from '../channels/access.ts';
import { THREAD_KINDS } from '../integrations/threads.ts';
import { carries } from './shownIn.ts';

/**
 * A conversation's inbox kind: its integration's kind, or the thread kind its external id starts
 * with, such as `facebook-post`. The sidebar's counts, the list's filter and the reports use it.
 */
export const conversationKind = sql<string>`case ${sql.join(
  THREAD_KINDS.map(
    (thread) => sql`when ${integrations.kind} = ${thread.integrationKind}
      and starts_with(${conversations.externalId}, ${thread.prefix}) then ${thread.kind}`,
  ),
  sql` `,
)} else ${integrations.kind} end`;

/** An integration kind and the thread kinds split off it, which show even with none unread. */
const kindsOf = (kind: string) => [
  kind,
  ...THREAD_KINDS.filter((thread) => thread.integrationKind === kind).map((thread) => thread.kind),
];

/** Each channel's inbox kinds, from its active integrations, with the caller's unread in each. */
export const channelKinds = async (tx: Tx, member: PluginMember, unread: SQL | undefined) => {
  const active = await tx
    .selectDistinct({ channelId: integrations.channelId, kind: integrations.kind })
    .from(integrations)
    .leftJoin(channelMembers, membership(member, integrations.channelId))
    // An archived integration leaves the sidebar, as the old one did.
    .where(and(seenBy(member, integrations.channelId), eq(integrations.isActive, true)))
    .orderBy(asc(integrations.kind));

  const counts = await tx
    .select({ channelId: integrations.channelId, kind: conversationKind, unread: count() })
    .from(integrations)
    .leftJoin(channelMembers, membership(member, integrations.channelId))
    // A page in several channels counts its conversations in each.
    .innerJoin(conversations, carries(integrations))
    .where(and(seenBy(member, integrations.channelId), eq(integrations.isActive, true), unread))
    .groupBy(integrations.channelId, sql`2`);

  const unreadOf = new Map(counts.map((row) => [`${row.channelId}:${row.kind}`, row.unread]));

  return active.flatMap((row) =>
    kindsOf(row.kind).map((kind) => ({
      channelId: row.channelId,
      kind,
      unread: unreadOf.get(`${row.channelId}:${kind}`) ?? 0,
    })),
  );
};

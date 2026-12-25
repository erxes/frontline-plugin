import { sql } from 'drizzle-orm';
import { conversations, integrations } from '#/db/inbox.ts';
import { THREAD_KINDS } from '../integrations/threads.ts';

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
export const kindsOf = (kind: string) => [
  kind,
  ...THREAD_KINDS.filter((thread) => thread.integrationKind === kind).map((thread) => thread.kind),
];

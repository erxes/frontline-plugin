import { and, count, countDistinct, desc, eq, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '#/db/client.ts';
import { agents } from '#/db/agents.ts';
import { conversations, messages } from '#/db/inbox.ts';
import { Count } from './shared.ts';

/** A message to the customer from neither them nor a member: an agent's or an automation's. */
export const fromBot = sql`${messages.customerId} is null and ${messages.userId} is null and not ${messages.internal}`;

/** What one bot did in direct conversations. */
export const BotRow = z.object({
  /** The agent, or null for messages no agent wrote: automations' and away messages. */
  agentId: z.string().nullable(),
  /** The agent's name, or null once it is deleted. */
  name: z.string().nullable(),
  /** Conversations that started in the period and it wrote in. */
  conversations: Count,
  /** Messages it wrote in the period. */
  messages: Count,
});

/** The agent that wrote a bot's message, '' for none, so two counts of it join. */
const writer = sql<string>`coalesce(${messages.providerData} ->> 'agentId', '')`;

/**
 * What each bot did: the conversations `opened` keeps that it wrote in, and its messages that
 * `written` keeps. The busiest comes first.
 */
export const botRows = (tx: Tx, { opened, written }: { opened?: SQL; written?: SQL }) => {
  const answered = tx
    .select({
      by: writer.as('answered_by'),
      total: countDistinct(conversations.id).as('answered_total'),
    })
    .from(conversations)
    .innerJoin(messages, eq(messages.conversationId, conversations.id))
    .where(and(opened, fromBot))
    .groupBy(sql`1`)
    .as('answered');

  const wrote = tx
    .select({ by: writer.as('wrote_by'), total: count().as('wrote_total') })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(written, fromBot))
    .groupBy(sql`1`)
    .as('wrote');

  const by = sql<string>`coalesce(${answered.by}, ${wrote.by})`;

  return tx
    .select({
      agentId: sql<string | null>`nullif(${by}, '')`,
      name: agents.name,
      conversations: sql<number>`coalesce(${answered.total}, 0)`.mapWith(Number),
      messages: sql<number>`coalesce(${wrote.total}, 0)`.mapWith(Number),
    })
    .from(answered)
    .fullJoin(wrote, eq(wrote.by, answered.by))
    .leftJoin(agents, eq(agents.id, by))
    .orderBy(desc(sql`3`), desc(sql`4`), sql`1`);
};

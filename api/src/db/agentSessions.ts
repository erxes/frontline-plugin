import { foreignKey, index, text, timestamp } from 'drizzle-orm/pg-core';
import { conversations } from './inbox.ts';
import { id, table } from './table.ts';

/**
 * One stretch of a conversation a customer agent answered, from its first answer (`createdAt`)
 * until the conversation is resolved or the agent has said nothing for `AGENT_QUIET`; its next
 * answer after that starts another. `personAt` is when a person first stepped in: a member
 * replied, sent the agent's draft or was assigned it, or the agent handed it off. The
 * conversation keeps only who answers it now, so the reports count these
 * (`modules/reports/agents.ts`).
 */
export const agentSessions = table(
  'agent_sessions',
  {
    id: id(),
    orgId: text().notNull(),
    conversationId: text().notNull(),
    /** The agent that answered first. It stays when the agent is deleted. */
    agentId: text().notNull(),
    lastAnsweredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    personAt: timestamp({ withTimezone: true }),
    resolvedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'frontline_agent_sessions_conversation_fkey',
      columns: [t.orgId, t.conversationId],
      foreignColumns: [conversations.orgId, conversations.id],
    }).onDelete('cascade'),
    index('frontline_agent_sessions_org_conversation_idx').on(
      t.orgId,
      t.conversationId,
      t.lastAnsweredAt,
    ),
    // Reports count the ones started in a period, and list them newest first.
    index('frontline_agent_sessions_org_created_idx').on(t.orgId, t.createdAt, t.id),
  ],
);

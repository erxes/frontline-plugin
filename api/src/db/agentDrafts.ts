import type { AgentBlock } from '@erxes/core-contract';
import { foreignKey, jsonb, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { conversations } from './inbox.ts';
import { id, table } from './table.ts';

/**
 * What a shadow agent (`AGENT_MODES` in `inbox.ts`) would have answered in a conversation, for a
 * member to send, edit or dismiss: its latest answer only, with the blocks it showed, and why it
 * would hand the conversation to a person. It never reaches the customer by itself, and goes once
 * a member replies.
 */
export const agentDrafts = table(
  'agent_drafts',
  {
    id: id(),
    orgId: text().notNull(),
    conversationId: text().notNull(),
    agentId: text().notNull(),
    content: text().notNull().default(''),
    blocks: jsonb().$type<AgentBlock[]>().notNull().default([]),
    handedOffReason: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'frontline_agent_drafts_conversation_fkey',
      columns: [t.orgId, t.conversationId],
      foreignColumns: [conversations.orgId, conversations.id],
    }).onDelete('cascade'),
    uniqueIndex('frontline_agent_drafts_org_conversation_key').on(t.orgId, t.conversationId),
  ],
);

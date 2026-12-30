import type { PluginAgentRule } from '@erxes/core-contract';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { kbArticles, kbTopics } from './schema.ts';
import { id, stamps, table } from './table.ts';

/**
 * An AI agent that answers customers behind the integrations that name it
 * (`frontline_integrations.agent_id`). Core's agent engine runs it and asks frontline for what it
 * runs with (`modules/agents/engine.ts`).
 */
export const agents = table(
  'agents',
  {
    id: id(),
    orgId: text().notNull(),
    name: text().notNull(),
    /** What it is told: 12,000 characters at most, as core takes them. */
    instructions: text().notNull(),
    /** The AI provider and model it runs on; null: the organisation's default. */
    provider: text(),
    model: text(),
    /** Whether it may search the web. */
    web: boolean().notNull().default(false),
    /** The core portal whose customers it sells to, or null. */
    portalId: text(),
    /**
     * What it may change through that portal: one rule per procedure, which core holds it to at the
     * call itself. A procedure without one asks a person first.
     */
    actionRules: jsonb().$type<PluginAgentRule[]>().notNull().default([]),
    /** When it got what core's agent of its id was taught; null: it waits (`modules/agents/copy.ts`). */
    carriedAt: timestamp({ withTimezone: true }).defaultNow(),
    ...stamps(),
  },
  (t) => [
    unique('frontline_agents_org_id_key').on(t.orgId, t.id),
    index('frontline_agents_org_created_idx').on(t.orgId, t.createdAt, t.id),
  ],
);

/**
 * What one agent may look up: a knowledge base's published public articles (`topicId`), or one
 * article (`articleId`), which may be a private one.
 */
export const agentKnowledge = table(
  'agent_knowledge',
  {
    id: id(),
    orgId: text().notNull(),
    agentId: text().notNull(),
    topicId: text(),
    articleId: text(),
    ...stamps(),
  },
  (t) => [
    foreignKey({
      name: 'frontline_agent_knowledge_agent_fkey',
      columns: [t.orgId, t.agentId],
      foreignColumns: [agents.orgId, agents.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'frontline_agent_knowledge_topic_fkey',
      columns: [t.orgId, t.topicId],
      foreignColumns: [kbTopics.orgId, kbTopics.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'frontline_agent_knowledge_article_fkey',
      columns: [t.orgId, t.articleId],
      foreignColumns: [kbArticles.orgId, kbArticles.id],
    }).onDelete('cascade'),
    // They lead with what a delete cascades from.
    unique('frontline_agent_knowledge_org_topic_agent_key').on(t.orgId, t.topicId, t.agentId),
    unique('frontline_agent_knowledge_org_article_agent_key').on(t.orgId, t.articleId, t.agentId),
    index('frontline_agent_knowledge_org_agent_idx').on(t.orgId, t.agentId),
    check(
      'frontline_agent_knowledge_one_check',
      sql`num_nonnulls(${t.topicId}, ${t.articleId}) = 1`,
    ),
  ],
);

import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { agentKnowledge, agents } from '#/db/agents.ts';
import type { Tx } from '#/db/client.ts';
import { KB_ARTICLE_STATUSES, kbArticles, kbCategories, kbTopics } from '#/db/schema.ts';
import { writes } from '#/orpc.ts';
import { topicFor } from '../knowledgebase/shared.ts';

/**
 * One thing an agent may look up, as its page lists it: a knowledge base with how many articles
 * it gives, or an article with its status, how much text it holds and its file's name.
 */
export const Knowledge = z.object({
  id: z.string(),
  topicId: z.string().nullable(),
  articleId: z.string().nullable(),
  title: z.string(),
  articleCount: z.number().nullable(),
  articleStatus: z.enum(KB_ARTICLE_STATUSES).nullable(),
  articleTopicId: z.string().nullable(),
  wordCount: z.number().nullable(),
  fileName: z.string().nullable(),
});

/** The articles of a knowledge base that its agents give customers, as `search.ts` says. */
const givenCount = sql<number | null>`case when ${agentKnowledge.topicId} is null then null else (
  select count(*)::int from ${kbArticles} given
  join ${kbCategories} filed on filed.id = given.category_id
  where filed.topic_id = ${agentKnowledge.topicId}
    and given.status = 'publish' and not given.is_private
) end`;

const wordCount = sql<number | null>`case when ${kbArticles.id} is null then null else
  coalesce(array_length(regexp_split_to_array(nullif(btrim(${kbArticles.plainText}), ''), '\\s+'), 1), 0)
end`;

/** What the agent may look up, knowledge bases first, then articles, each oldest first. */
export const knowledgeOf = (tx: Tx, agentId: string) =>
  tx
    .select({
      id: agentKnowledge.id,
      topicId: agentKnowledge.topicId,
      articleId: agentKnowledge.articleId,
      title: sql<string>`coalesce(${kbTopics.title}, ${kbArticles.title})`,
      articleCount: givenCount,
      articleStatus: kbArticles.status,
      articleTopicId: kbCategories.topicId,
      wordCount,
      fileName: sql<string | null>`${kbArticles.attachments} -> 0 ->> 'name'`,
    })
    .from(agentKnowledge)
    .leftJoin(kbTopics, eq(kbTopics.id, agentKnowledge.topicId))
    .leftJoin(kbArticles, eq(kbArticles.id, agentKnowledge.articleId))
    .leftJoin(kbCategories, eq(kbCategories.id, kbArticles.categoryId))
    .where(eq(agentKnowledge.agentId, agentId))
    .orderBy(
      sql`${agentKnowledge.articleId} is not null`,
      asc(agentKnowledge.createdAt),
      asc(agentKnowledge.id),
    );

/** What an agent knows its customers may hear, so who picks it reads it themselves. */
const mayRead = (member: PluginMember) => {
  if (!member.can(PERMISSIONS.kbView))
    throw new ORPCError('FORBIDDEN', { message: `You need the ${PERMISSIONS.kbView} permission` });
};

const assertAgent = async (tx: Tx, id: string) => {
  const [agent] = await tx.select({ id: agents.id }).from(agents).where(eq(agents.id, id));

  if (!agent) throw new ORPCError('NOT_FOUND', { message: 'No such agent' });
};

const assertArticle = async (tx: Tx, id: string) => {
  const [article] = await tx
    .select({ id: kbArticles.id })
    .from(kbArticles)
    .where(eq(kbArticles.id, id));

  if (!article) throw new ORPCError('NOT_FOUND', { message: 'No such article' });
};

/** The agent's id and one thing it may look up: a knowledge base, or an article. */
const Thing = z
  .object({
    id: z.string(),
    topicId: z.string().optional(),
    articleId: z.string().optional(),
  })
  .refine(
    (input) => Boolean(input.topicId) !== Boolean(input.articleId),
    'Send topicId or articleId',
  );

/** Attaching what the agent has already changes nothing. */
const attach = writes(PERMISSIONS.integrationManage)
  .route({
    summary:
      'Let a customer agent look up a knowledge base (its published public articles) or one article, which may be private',
  })
  .input(Thing)
  .output(z.array(Knowledge))
  .handler(async ({ input: { id, topicId, articleId }, context: { tx, member } }) => {
    mayRead(member);
    await assertAgent(tx, id);

    if (topicId) await topicFor(tx, topicId);

    if (articleId) await assertArticle(tx, articleId);

    await tx
      .insert(agentKnowledge)
      .values({ orgId: member.orgId, agentId: id, topicId, articleId, createdBy: member.userId })
      .onConflictDoNothing();

    return knowledgeOf(tx, id);
  });

/** The article or knowledge base stays; only the agent stops looking it up. */
const detach = writes(PERMISSIONS.integrationManage)
  .route({ summary: 'Stop a customer agent looking up a knowledge base or an article' })
  .input(z.object({ id: z.string(), knowledgeId: z.string() }))
  .output(z.array(Knowledge))
  .handler(async ({ input, context: { tx } }) => {
    await tx
      .delete(agentKnowledge)
      .where(and(eq(agentKnowledge.id, input.knowledgeId), eq(agentKnowledge.agentId, input.id)));

    return knowledgeOf(tx, input.id);
  });

export const agentKnowledgeProcedures = { attach, detach };

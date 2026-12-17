import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { config } from '#/config.ts';
import { agentKnowledge, agents } from '#/db/agents.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { helpCenters } from '#/db/helpcenter.ts';
import { kbArticles, kbCategories, kbTopics } from '#/db/schema.ts';
import { articleSearch, wordsOf } from '../knowledgebase/shared.ts';
import { published } from '../shownFiles.ts';
import { bestPassages } from './passages.ts';

/** How many passages a search gives the agent, and how many articles it reads for them. */
const PASSAGES = 5;
const ARTICLES = 10;

/**
 * The articles the agent may look up: the published public ones of the knowledge bases attached
 * to it, and the published ones attached themselves, which may be private. A draft, a scheduled
 * or an archived article never, nor another agent's.
 */
const knownTo = (tx: Tx, agentId: string) => {
  const attached = tx
    .select({ topicId: agentKnowledge.topicId, articleId: agentKnowledge.articleId })
    .from(agentKnowledge)
    .where(eq(agentKnowledge.agentId, agentId))
    .as('attached');

  const topics = tx.select({ id: attached.topicId }).from(attached);
  const articles = tx.select({ id: attached.articleId }).from(attached);

  return and(
    eq(kbArticles.status, 'publish'),
    or(and(published, inArray(kbCategories.topicId, topics)), inArray(kbArticles.id, articles)),
  );
};

/** The address of a help center's site: its own domain once that is served, else frontline's. */
const siteUrl = sql<string>`case
  when ${helpCenters.domainStatus} = 'active' and ${helpCenters.sslStatus} = 'active'
  then 'https://' || ${helpCenters.hostname}
  else ${`${config.publicUrl}/help/`} || ${helpCenters.publicKey}
end`;

/** Where a customer reads the article: a help center of its knowledge base; null when private. */
const articleUrl = sql<string | null>`case when ${kbArticles.isPrivate} then null else (
  select ${siteUrl} || '/articles/' || ${kbArticles.id} from ${helpCenters}
  where ${helpCenters.kbTopicId} = ${kbCategories.topicId}
  order by ${helpCenters.createdAt} limit 1
) end`;

/** The passages of what the agent may look up that answer `query` best. */
export const searchKnowledge = (orgId: string, instance: string, query: string) =>
  withOrg(orgId, async (tx) => {
    const [agent] = await tx
      .select({ id: agents.id })
      .from(agents)
      .where(or(eq(agents.id, instance), eq(agents.coreAgentId, instance)))
      .orderBy(desc(eq(agents.id, instance)))
      .limit(1);

    if (!agent) return [];
    const { matches, rank } = articleSearch(query, knownTo(tx, agent.id));

    const articles = await tx
      .select({ title: kbArticles.title, content: kbArticles.content, url: articleUrl })
      .from(kbArticles)
      .innerJoin(kbCategories, eq(kbCategories.id, kbArticles.categoryId))
      .where(matches)
      .orderBy(...rank)
      .limit(ARTICLES);

    return bestPassages(articles, wordsOf(query))
      .slice(0, PASSAGES)
      .map(({ article: { title, url }, text }) => ({ title, text, url }));
  });

/** What the agent can look up, by title: its knowledge bases, then its articles. */
export const knowledgeTitles = async (tx: Tx, agentId: string) => {
  const rows = await tx
    .select({ topic: kbTopics.title, article: kbArticles.title, status: kbArticles.status })
    .from(agentKnowledge)
    .leftJoin(kbTopics, eq(kbTopics.id, agentKnowledge.topicId))
    .leftJoin(kbArticles, eq(kbArticles.id, agentKnowledge.articleId))
    .where(eq(agentKnowledge.agentId, agentId))
    .orderBy(desc(agentKnowledge.topicId), kbArticles.title);

  return rows
    .filter((row) => row.status === null || row.status === 'publish')
    .flatMap((row) => row.topic ?? row.article ?? []);
};

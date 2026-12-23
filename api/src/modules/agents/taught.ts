import { and, eq, isNull } from 'drizzle-orm';
import { core } from '#/core.ts';
import { agentKnowledge, agents } from '#/db/agents.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { kbArticles } from '#/db/schema.ts';
import { logger } from '#/logger.ts';
import { articleOf } from '../knowledgebase/fileText.ts';
import { INSTRUCTIONS_MAX } from './agents.ts';
import { filesCategory } from './files.ts';

type Agent = typeof agents.$inferSelect;

const ROOM_FOR_TITLES = 1000;

const taughtIn = async (orgId: string, { id, memory }: { id: string; memory: boolean }) => {
  const { agents: engine } = core.forOrg(orgId);

  const [skills, memories] = await Promise.all([
    engine.skills({ id }),
    memory ? engine.memories({ id }) : { data: [] },
  ]);

  const facts = memories.data.filter(({ customerId }) => customerId === null);

  return [
    ...(facts.length
      ? [`## Remember\n${facts.map(({ content }) => `- ${content}`).join('\n')}`]
      : []),
    ...skills.own.map(
      ({ name, description, instructions }) => `## ${name}\n${description}\n\n${instructions}`,
    ),
  ];
};

const fitted = (instructions: string, taught: string[]) => {
  const left: string[] = [];
  let told = instructions;

  for (const part of taught) {
    const next = `${told}\n\n${part}`;

    if (next.length > INSTRUCTIONS_MAX - ROOM_FOR_TITLES) left.push(part);
    else told = next;
  }

  return { told, left };
};

const asArticle = async (tx: Tx, agent: Agent, parts: string[]) => {
  const row = { orgId: agent.orgId, createdBy: agent.createdBy };

  const [article] = await tx
    .insert(kbArticles)
    .values({
      ...row,
      ...articleOf(`What ${agent.name} was taught`, parts.join('\n\n')),
      categoryId: await filesCategory(tx, { orgId: agent.orgId, userId: agent.createdBy }),
      status: 'publish',
      publishedAt: new Date(),
      isPrivate: true,
    })
    .returning({ articleId: kbArticles.id });

  if (article) await tx.insert(agentKnowledge).values({ ...row, ...article, agentId: agent.id });
};

export const carryTaught = async (
  orgId: string,
  id: string,
  theirs: { id: string; memory: boolean } | undefined,
) => {
  const taught = theirs ? await taughtIn(orgId, theirs) : [];

  return withOrg(orgId, async (tx) => {
    const [agent] = await tx
      .select()
      .from(agents)
      .where(and(eq(agents.id, id), isNull(agents.carriedAt)))
      .for('update');

    if (!agent) return;

    const { told, left } = fitted(agent.instructions, taught);

    await tx
      .update(agents)
      .set({ instructions: told, carriedAt: new Date() })
      .where(eq(agents.id, id));

    if (left.length) await asArticle(tx, agent, left);

    logger.info(
      { orgId, agentId: id, taught: taught.length, inArticle: left.length },
      "core's agent moved to frontline with what it was taught",
    );
  });
};

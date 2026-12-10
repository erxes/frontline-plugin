import { inArray, isNotNull } from 'drizzle-orm';
import { core, refusedByCore } from '#/core.ts';
import { agentKnowledge, agents } from '#/db/agents.ts';
import { withOrg } from '#/db/client.ts';
import { integrations } from '#/db/inbox.ts';
import { kbTopics } from '#/db/schema.ts';
import { logger } from '#/logger.ts';

/**
 * Copies the organisation's customer agents from core, where they were made before frontline had
 * its own: each one an integration answers with, AI employees too, and each that isn't an AI
 * employee. A copy keeps its id, so the integrations keep their agent, and may look up every
 * knowledge base, as it could in core. A later run copies only what an integration still lacks:
 * the rows the team edited stay as they are, and the copies they deleted stay deleted.
 */
export const copyCoreAgents = async (orgId: string) => {
  const theirs = await core
    .forOrg(orgId)
    .agents.list()
    .catch((error: unknown) => {
      if (!refusedByCore(error)) throw error;

      logger.info({ err: error, orgId }, 'core keeps its agents until the owner approves');

      return null;
    });

  if (!theirs?.data.length) return { copied: 0 };

  return withOrg(orgId, async (tx) => {
    const ids = theirs.data.map(({ id }) => id);
    const copiedBefore = await tx.select().from(agents).where(inArray(agents.id, ids)).limit(1);

    const answering = await tx
      .selectDistinct({ id: integrations.agentId })
      .from(integrations)
      .where(isNotNull(integrations.agentId));

    const needed = new Set(answering.map(({ id }) => id));

    const chosen = theirs.data.filter(
      (agent) => needed.has(agent.id) || (copiedBefore.length === 0 && !agent.inTeam),
    );

    if (!chosen.length) return { copied: 0 };

    const copied = await tx
      .insert(agents)
      .values(
        chosen.map(({ id, name, instructions, provider, model, web, portalId, createdBy }) => ({
          id,
          orgId,
          name,
          instructions,
          provider,
          model,
          web,
          portalId,
          createdBy,
        })),
      )
      .onConflictDoNothing({ target: agents.id })
      .returning({ agentId: agents.id, createdBy: agents.createdBy });

    const topics = await tx.select({ topicId: kbTopics.id }).from(kbTopics);

    const attached = copied.flatMap((copy) =>
      topics.map(({ topicId }) => ({ ...copy, orgId, topicId })),
    );

    if (attached.length) await tx.insert(agentKnowledge).values(attached);

    return { copied: copied.length };
  });
};

import { inArray, isNotNull, isNull } from 'drizzle-orm';
import { core, refusedByCore } from '#/core.ts';
import { agentKnowledge, agents } from '#/db/agents.ts';
import { withOrg } from '#/db/client.ts';
import { integrations } from '#/db/inbox.ts';
import { kbTopics } from '#/db/schema.ts';
import { logger } from '#/logger.ts';
import { inOrder } from '../integrations/provider.ts';
import { carryTaught } from './taught.ts';

/** The organisation's agents in core, or null until its owner lets frontline read them. */
const agentsInCore = async (orgId: string) => {
  const theirs = await core
    .forOrg(orgId)
    .agents.list()
    .catch((error: unknown) => {
      if (!refusedByCore(error)) throw error;

      logger.info({ err: error, orgId }, 'core keeps its agents until the owner approves');

      return null;
    });

  return theirs?.data ?? null;
};

type CoreAgents = NonNullable<Awaited<ReturnType<typeof agentsInCore>>>;

/**
 * Copies the organisation's customer agents from core, where they were made before frontline had
 * its own: each one an integration answers with, AI employees too, and each that isn't an AI
 * employee. A copy keeps its id, so the integrations keep their agent, and may look up every
 * knowledge base, as it could in core. A later run copies only what an integration still lacks:
 * the rows the team edited stay as they are, and the copies they deleted stay deleted.
 */
const copyMissing = (orgId: string, theirs: CoreAgents) =>
  withOrg(orgId, async (tx) => {
    const ids = theirs.map(({ id }) => id);
    const copiedBefore = await tx.select().from(agents).where(inArray(agents.id, ids)).limit(1);

    const answering = await tx
      .selectDistinct({ id: integrations.agentId })
      .from(integrations)
      .where(isNotNull(integrations.agentId));

    const needed = new Set(answering.map(({ id }) => id));

    const chosen = theirs.filter(
      (agent) => needed.has(agent.id) || (copiedBefore.length === 0 && !agent.inTeam),
    );

    if (!chosen.length) return 0;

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
          carriedAt: null,
        })),
      )
      .onConflictDoNothing({ target: agents.id })
      .returning({ agentId: agents.id, createdBy: agents.createdBy });

    const topics = await tx.select({ topicId: kbTopics.id }).from(kbTopics);

    const attached = copied.flatMap((copy) =>
      topics.map(({ topicId }) => ({ ...copy, orgId, topicId })),
    );

    if (attached.length) await tx.insert(agentKnowledge).values(attached);

    return copied.length;
  });

/**
 * Moves core's customer agents to frontline: copies those it lacks, then gives each copy what the
 * team taught core's, its skills and the facts it remembered. An agent whose `carriedAt` is null
 * waits for that, so a run that fails goes on where it stopped.
 */
export const moveCoreAgents = async (orgId: string) => {
  const theirs = await agentsInCore(orgId);

  if (!theirs) return { copied: 0, carried: 0 };

  const copied = theirs.length ? await copyMissing(orgId, theirs) : 0;

  const waiting = await withOrg(orgId, (tx) =>
    tx.select({ id: agents.id }).from(agents).where(isNull(agents.carriedAt)),
  );

  await inOrder(waiting, ({ id }) =>
    carryTaught(
      orgId,
      id,
      theirs.find((agent) => agent.id === id),
    ),
  );

  return { copied, carried: waiting.length };
};

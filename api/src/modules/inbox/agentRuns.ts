import { AgentRun } from '@erxes/core-contract';
import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { core, CUSTOMER_AGENT } from '#/core.ts';
import { agents } from '#/db/agents.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { withOrg } from '#/db/client.ts';
import { readsWithCore, writesWithCore } from '#/orpc.ts';
import { conversationById } from './shared.ts';

/**
 * The agent of a conversation the member sees, its integration's, or BAD_REQUEST, and whether it
 * is frontline's own.
 */
const agentOf = (member: PluginMember, id: string) =>
  withOrg(member.orgId, async (tx) => {
    const { agentId } = await conversationById(tx, member, id);

    if (!agentId)
      throw new ORPCError('BAD_REQUEST', { message: 'No agent answers this conversation' });

    const [agent] = await tx
      .select({ coreAgentId: agents.coreAgentId })
      .from(agents)
      .where(eq(agents.id, agentId));

    if (!agent) throw new ORPCError('NOT_FOUND');

    return { agentId, coreAgentId: agent.coreAgentId };
  });

/** A conversation of frontline's own agent, as core's engine names it. */
const chatOf = (agentId: string, id: string) => ({
  key: CUSTOMER_AGENT,
  instance: agentId,
  conversation: id,
});

/** Core answers 404 for a conversation its agent never ran in, such as before the agent changed. */
const neverRan = (error: unknown) => error instanceof ORPCError && error.status === 404;

const Input = z.object({ id: z.string() });

/**
 * The latest runs of the conversation's agent in it, newest first: what the customer wrote, the
 * answer, the model, the API calls and whether it handed off. Core reads them for the plugin.
 */
const agentRuns = readsWithCore(PERMISSIONS.inboxView, Input, async (member, { id }) => {
  const { agentId, coreAgentId } = await agentOf(member, id);
  const { agents: engine } = core.forOrg(member.orgId);

  const latest = !coreAgentId
    ? engine.pluginRuns(chatOf(agentId, id)).then(({ data }) => data)
    : engine.runs({ id: coreAgentId, key: id }).then(({ data }) => data[0]?.runs ?? []);

  const runs = await latest.catch((error: unknown) => {
    if (neverRan(error)) return [];

    throw error;
  });

  return { agentId, runs };
})
  .route({
    summary:
      "List the latest runs of a conversation's AI agent, newest first, with its answers, model and handoffs",
  })
  // Core's client hands `at` over as the ISO string it sent, so it passes through as one.
  .output(
    z.object({ agentId: z.string(), runs: z.array(AgentRun.extend({ at: z.iso.datetime() })) }),
  )
  .handler(({ context: { fromCore } }) => fromCore);

/** Makes the conversation's agent forget it, so the customer's next message starts afresh. */
const restartAgent = writesWithCore(PERMISSIONS.inboxView, Input, async (member, { id }) => {
  const { agentId, coreAgentId } = await agentOf(member, id);
  const { agents: engine } = core.forOrg(member.orgId);

  const restarted = !coreAgentId
    ? engine.pluginRestart(chatOf(agentId, id))
    : engine.restart({ id: coreAgentId, key: id });

  return restarted.catch((error: unknown) => {
    if (neverRan(error))
      throw new ORPCError('BAD_REQUEST', {
        message: 'The agent has not answered this conversation yet',
      });

    throw error;
  });
})
  .route({
    summary:
      "Restart a conversation's AI agent, so the customer's next message starts a fresh exchange",
  })
  .output(z.object({ ok: z.literal(true) }))
  .handler(({ context: { fromCore } }) => fromCore);

export const agentRunProcedures = { agentRuns, restartAgent };

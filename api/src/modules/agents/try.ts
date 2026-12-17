import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { CUSTOMER_AGENT, patientCore } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { withOrg } from '#/db/client.ts';
import { writesWithCore } from '#/orpc.ts';
import { agentFor } from './agents.ts';

const Input = z.object({
  id: z.string(),
  text: z.string().trim().min(1).max(10_000),
  restart: z.boolean().default(false),
});

/** Sends the message into the member's own try conversation with the agent and waits. */
const ask = async (member: PluginMember, { id, text, restart }: z.output<typeof Input>) => {
  const agent = await withOrg(member.orgId, (tx) => agentFor(tx, id));

  if (agent.coreAgentId)
    throw new ORPCError('BAD_REQUEST', { message: 'Try this AI employee in core' });

  const { agents: engine } = patientCore.forOrg(member.orgId);

  const conversation = {
    key: CUSTOMER_AGENT,
    instance: id,
    conversation: `try-${member.userId}`,
  };

  if (restart) await engine.pluginRestart(conversation);

  return engine.pluginAsk({ ...conversation, text });
};

/**
 * Asks the agent as a customer who isn't signed in would, in a conversation only this member
 * has. `restart` forgets it first, so the agent's latest changes answer.
 */
const tryIt = writesWithCore(PERMISSIONS.integrationManage, Input, ask)
  .route({ summary: 'Ask a customer agent as a customer would, and wait for its answer' })
  .output(z.object({ answer: z.string(), handedOff: z.string().nullable() }))
  .handler(({ context: { fromCore } }) => fromCore);

export const agentTryProcedures = { try: tryIt };

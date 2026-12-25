import { AgentBlock, AgentCall } from '@erxes/core-contract';
import type { PluginMember } from '@erxes/plugin-sdk';
import { z } from 'zod';
import { CUSTOMER_AGENT, patientCore } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { withOrg } from '#/db/client.ts';
import { writesWithCore } from '#/orpc.ts';
import { adPrompt } from '../integrations/providers/metaReferrals.ts';
import { agentFor } from './agents.ts';
import { Blocks } from './blocks.ts';
import { callsOf } from './calls.ts';

const Input = z.object({
  id: z.string(),
  text: z.string().trim().min(1).max(10_000),
  restart: z.boolean().default(false),
  /** The text of a Meta ad or post the customer opened, sent before the message as an ad's is. */
  ad: z.string().trim().max(2000).optional(),
});

/** Sends the message into the member's own try conversation with the agent and waits. */
const ask = async (member: PluginMember, { id, text, restart, ad }: z.output<typeof Input>) => {
  await withOrg(member.orgId, (tx) => agentFor(tx, id));

  const { agents: engine } = patientCore.forOrg(member.orgId);

  const chat = { key: CUSTOMER_AGENT, instance: id, conversation: `try-${member.userId}` };

  if (restart) await engine.pluginRestart(chat);

  const prefix = ad ? adPrompt({ adId: null, title: null, postId: null, post: ad }) : '';
  const answer = await engine.pluginAsk({ ...chat, text: prefix + text });

  return {
    answer: answer.answer,
    blocks: Blocks.parse(answer.blocks),
    model: answer.model,
    handedOff: answer.handedOff,
    calls: await callsOf(member.orgId, chat),
  };
};

/**
 * Asks the agent as a customer who isn't signed in would, in a conversation only this member
 * has. `restart` forgets it first, so the agent's latest changes answer; `ad` sends an ad's text
 * before the message, as a customer who opened it.
 */
const tryIt = writesWithCore(PERMISSIONS.integrationManage, Input, ask)
  .route({
    summary:
      'Ask a customer agent as a customer would, optionally after an ad, and wait for its answer, blocks and API calls',
  })
  .output(
    z.object({
      answer: z.string(),
      blocks: z.array(AgentBlock),
      model: z.string().nullable(),
      handedOff: z.string().nullable(),
      calls: z.array(AgentCall),
    }),
  )
  .handler(({ context: { fromCore } }) => fromCore);

export const agentTryProcedures = { try: tryIt };

import { PluginAgentApproval } from '@erxes/core-contract';
import { passCoreError, type PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { core, CUSTOMER_AGENT } from '#/core.ts';
import { agents } from '#/db/agents.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { integrations, messages } from '#/db/inbox.ts';
import { readsWithCore, writesWithCore } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { refuseSupport } from '../support.ts';
import { handToPerson } from './operator.ts';
import { agentWorksAt } from './rollout.ts';
import { conversationById, conversationsFor, signalMembers } from './shared.ts';

// Core's client hands dates over as the ISO strings it sent, so they pass through as strings.
const AgentApproval = PluginAgentApproval.omit({
  agentKey: true,
  instance: true,
  conversation: true,
}).extend({
  decidedAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});

/** The conversation as the member sees it, with its agent when that is frontline's own. */
const agentIn = async (tx: Tx, member: PluginMember, id: string) => {
  const conversation = await conversationById(tx, member, id);

  const [agent] = conversation.agentId
    ? await tx.select({ id: agents.id }).from(agents).where(eq(agents.id, conversation.agentId))
    : [];

  return { ...conversation, agentId: agent?.id ?? null };
};

/** The customer's newest message, which a yes must have seen. */
const lastFromCustomer = async (tx: Tx, conversationId: string) => {
  const [last] = await tx
    .select({ id: messages.id, content: messages.content, createdAt: messages.createdAt })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), isNotNull(messages.customerId)))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);

  return last ?? null;
};

/** What the agent asked a person in the conversation, newest first. */
export const approvalsOf = (orgId: string, agentId: string, conversationId: string) =>
  core
    .forOrg(orgId)
    .agents.pluginApprovals({
      key: CUSTOMER_AGENT,
      instance: agentId,
      conversation: conversationId,
    })
    .then(({ data }) => data);

const Input = z.object({ id: z.string() });

const agentApprovals = readsWithCore(PERMISSIONS.inboxView, Input, async (member, { id }) => {
  const { agentId, lastMessage } = await withOrg(member.orgId, async (tx) => ({
    agentId: (await agentIn(tx, member, id)).agentId,
    lastMessage: await lastFromCustomer(tx, id),
  }));

  return {
    approvals: agentId
      ? await approvalsOf(member.orgId, agentId, id).catch(passCoreError('agents'))
      : [],
    lastMessage,
  };
})
  .route({
    summary:
      "List what a conversation's AI agent asked before doing for the customer, newest first, and the customer's last message",
  })
  .output(
    z.object({
      approvals: z.array(AgentApproval),
      lastMessage: z
        .object({ id: z.string(), content: z.string(), createdAt: z.date() })
        .nullable(),
    }),
  )
  .handler(({ context: { fromCore } }) => fromCore);

const Decision = z.object({
  id: z.string(),
  approvalId: z.string(),
  decision: z.enum(['approve', 'decline']),
  /** The customer's last message the member saw; a newer one refuses a yes. */
  lastMessageId: z.string().nullable(),
});

/**
 * Whether the agent goes on with the customer itself: it has the conversation, or only drafts, and
 * works now. The member must see the conversation, and say yes knowing what the customer wrote last.
 */
const readyToDecide = (
  member: PluginMember,
  { id, decision, lastMessageId }: z.output<typeof Decision>,
) =>
  withOrg(member.orgId, async (tx) => {
    const { agentId, agentMode, operator, integrationId } = await agentIn(tx, member, id);

    if (!agentId) throw new ORPCError('NOT_FOUND', { message: 'No AI agent asks here now' });

    const last = await lastFromCustomer(tx, id);

    if (decision === 'approve' && last && last.id !== lastMessageId)
      throw new ORPCError('CONFLICT', {
        message: 'The customer wrote again. Read their message, then answer the agent.',
      });

    const [integration] = await tx
      .select({ schedule: integrations.agentSchedule })
      .from(integrations)
      .where(eq(integrations.id, integrationId));

    const answers = agentMode === 'shadow' || operator === 'bot';

    return { agentId, resume: answers && agentWorksAt(integration?.schedule ?? null) };
  });

/**
 * A member's yes or no to what the agent asked. Core makes exactly the call it kept, once however
 * often it hears yes, after asking frontline for the agent's rules again. An agent that can't go on
 * with the customer, such as outside its hours, leaves the conversation to a person.
 */
const decideAgentApproval = writesWithCore(
  PERMISSIONS.agentApprove,
  Decision,
  async (member, input) => {
    refuseSupport(member);

    const { agentId, resume } = await readyToDecide(member, input);
    const { id, approvalId, decision } = input;
    const asked = await approvalsOf(member.orgId, agentId, id).catch(passCoreError('agents'));

    if (!asked.some((approval) => approval.id === approvalId))
      throw new ORPCError('NOT_FOUND', { message: 'The agent asked no such thing here' });

    return core
      .forOrg(member.orgId)
      .agents.pluginDecide({ id: approvalId, decision, userId: member.userId, resume })
      .catch(passCoreError('agents'));
  },
)
  .route({
    summary:
      "Say yes or no to what a conversation's AI agent asked to do; a yes makes exactly that call, once",
  })
  .output(AgentApproval.extend({ decided: z.boolean() }))
  .handler(async ({ input, context: { tx, member, fromCore } }) => {
    if (fromCore.decided && !fromCore.resumed) {
      const { agentMode, operator } = await conversationById(tx, member, input.id);

      if (agentMode === 'autopilot' && operator === 'bot')
        await handToPerson(tx, member.orgId, await conversationsFor(tx, member, [input.id]));
    }

    await signalMembers(tx, member.orgId, [input.id]);

    return fromCore;
  });

export const agentApprovalProcedures = { agentApprovals, decideAgentApproval };

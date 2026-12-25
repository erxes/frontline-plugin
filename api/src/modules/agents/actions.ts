import {
  type PluginAgentActions,
  PluginAgentActionInfo,
  type PluginAgentRule,
} from '@erxes/core-contract';
import { passCoreError } from '@erxes/plugin-sdk';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { core, CUSTOMER_AGENT } from '#/core.ts';
import type { Tx } from '#/db/client.ts';
import { conversations, integrations } from '#/db/inbox.ts';
import { readsWithCore } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { integrationConnected } from '../inbox/shownIn.ts';

/** Conversations no customer is in: a member's own (`try.ts`) and an eval's (`evalRun.ts`). */
const TESTS = /^(?:try|eval)-/;

const NOTHING = { test: false, otherwise: 'never', rules: [] } satisfies PluginAgentActions;

/**
 * What the agent may change in the conversation now, by its owner's rules. Core asks before every
 * call that changes something, and again before it makes one a person said yes to. On autopilot the
 * rules hold as set, while the agent has the conversation; in shadow it does nothing without a
 * person; once a person took over, or another agent answers, it changes nothing.
 */
export const actionsIn = async (
  tx: Tx,
  agent: { id: string; actionRules: PluginAgentRule[] },
  conversationId: string,
): Promise<PluginAgentActions> => {
  const rules = agent.actionRules;

  if (TESTS.test(conversationId)) return { test: true, otherwise: 'ask', rules };

  const [conversation] = await tx
    .select({ operator: conversations.operator, mode: integrations.agentMode })
    .from(conversations)
    .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
    .where(
      and(
        integrationConnected,
        eq(conversations.id, conversationId),
        eq(integrations.agentId, agent.id),
      ),
    );

  if (!conversation) return NOTHING;

  if (conversation.mode === 'shadow')
    return {
      test: false,
      otherwise: 'ask',
      rules: rules.map((rule) => (rule.action === 'allow' ? { ...rule, action: 'ask' } : rule)),
    };

  return conversation.operator === 'bot' ? { test: false, otherwise: 'ask', rules } : NOTHING;
};

const Input = z.object({ portalId: z.string().max(100) });

/** What an agent on the portal can change, which its page sets the rules for. */
const actions = readsWithCore(PERMISSIONS.integrationView, Input, (member, { portalId }) =>
  core
    .forOrg(member.orgId)
    .agents.pluginActions({ key: CUSTOMER_AGENT, portalId })
    .catch(passCoreError('agents')),
)
  .route({ summary: 'List what a customer agent on a portal can change, to set its rules' })
  .output(z.array(PluginAgentActionInfo))
  .handler(({ context: { fromCore } }) => fromCore.data);

export const agentActionProcedures = { actions };

import {
  type PluginAgentSetupAnswer,
  verifyCoreAgentKnowledge,
  verifyCoreAgentSetup,
} from '@erxes/plugin-sdk';
import { eq } from 'drizzle-orm';
import express from 'express';
import { signedByCore } from '#/config.ts';
import { CUSTOMER_AGENT } from '#/core.ts';
import { agents } from '#/db/agents.ts';
import { withOrg } from '#/db/client.ts';
import { conversations } from '#/db/inbox.ts';
import { fail, verifiedBy } from '../fail.ts';
import { actionsIn } from './actions.ts';
import { INSTRUCTIONS_MAX } from './agents.ts';
import { knowledgeTitles, searchKnowledge } from './search.ts';

/**
 * The agent's instructions, then what it can look up, so it knows when to search: as many titles
 * as fit in what core takes.
 */
const toldWith = (instructions: string, titles: string[]) =>
  titles.reduce((told, title, at) => {
    const next = `${told}${at === 0 ? '\n\nWhat you can look up:' : ''}\n- ${title}`;

    return next.length > INSTRUCTIONS_MAX ? told : next;
  }, instructions);

/** What the agent runs a conversation with, or null for an agent since deleted. */
const setupOf = (orgId: string, agentId: string, conversationId: string) =>
  withOrg(orgId, async (tx) => {
    const [agent] = await tx.select().from(agents).where(eq(agents.id, agentId));

    if (!agent) return null;

    const [conversation] = await tx
      .select({ customerId: conversations.agentCustomerId })
      .from(conversations)
      .where(eq(conversations.id, conversationId));

    const { provider, model, web, portalId } = agent;
    const titles = await knowledgeTitles(tx, agentId);

    return {
      instructions: toldWith(agent.instructions, titles),
      knowledge: titles.length > 0,
      provider,
      model,
      web,
      portalId,
      customerId: portalId && (conversation?.customerId ?? null),
      memory: true,
      audience: 'customer',
      actions: await actionsIn(tx, agent, conversationId),
    } satisfies PluginAgentSetupAnswer;
  });

/**
 * What core asks of an agent it runs for frontline, signed over the raw body as `verify` checks,
 * and as `answer` gives it: null for an agent since deleted. A member's own chat in core's
 * assistant is refused: a customer agent knows what its customers may, not what that member may.
 */
const asked =
  <Asked extends { key: string; userId?: string | null }>(
    what: string,
    verify: (...signed: Parameters<typeof verifyCoreAgentSetup>) => Promise<Asked>,
    answer: (request: Asked) => Promise<unknown>,
  ): express.RequestHandler =>
  async (req, res) => {
    const raw: unknown = req.body;
    const body = typeof raw === 'string' ? raw : '';

    const request = await verifiedBy(res, `agent ${what} token`, 'Only core runs agents', () =>
      verify(req.headers.authorization, body, signedByCore),
    );

    if (!request) return;

    if (request.userId || request.key !== CUSTOMER_AGENT) {
      res.status(403).json({ message: 'This agent answers customers' });

      return;
    }

    try {
      const answered = await answer(request);

      if (answered) res.json(answered);
      else res.status(404).json({ message: 'No such agent' });
    } catch (error) {
      fail(res, error, `agent ${what}`);
    }
  };

/** What core's agent engine asks of a conversation: what it runs with, and what the agent looks up. */
export const agentRoutes = () =>
  express
    .Router()
    .use(express.text({ type: '*/*' }))
    .post(
      `/${CUSTOMER_AGENT}/setup`,
      asked('setup', verifyCoreAgentSetup, ({ orgId, instance, conversation }) =>
        setupOf(orgId, instance, conversation),
      ),
    )
    .post(
      `/${CUSTOMER_AGENT}/knowledge`,
      asked('knowledge', verifyCoreAgentKnowledge, async ({ orgId, instance, query }) => ({
        data: await searchKnowledge(orgId, instance, query),
      })),
    );

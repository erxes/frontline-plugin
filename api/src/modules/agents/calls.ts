import type { PluginAgentConversation } from '@erxes/core-contract';
import type { z } from 'zod';
import { core } from '#/core.ts';
import { logger } from '#/logger.ts';

type Chat = z.input<typeof PluginAgentConversation>;

/** The API calls of the agent's latest run, or none when core can't list them: the answer stands. */
export const callsOf = async (orgId: string, chat: Chat) => {
  try {
    const { data } = await core.forOrg(orgId).agents.pluginRuns(chat);

    return data[0]?.calls ?? [];
  } catch (error) {
    logger.warn(
      { err: error, orgId, agentId: chat.instance, conversation: chat.conversation },
      'agent runs unavailable',
    );

    return [];
  }
};

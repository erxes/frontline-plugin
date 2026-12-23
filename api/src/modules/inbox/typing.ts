import { setTimeout } from 'node:timers/promises';
import { and, eq } from 'drizzle-orm';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, integrations } from '#/db/inbox.ts';
import { logger } from '#/logger.ts';
import { ADAPTERS, type Typing } from './adapters.ts';

/** A customer who hears nothing for this long sees no more dots, whatever became of the answer. */
const LONGEST_MS = 2 * 60 * 1000;

/** The latest message's turn in each conversation this process shows typing in. */
const turns = new Map<string, symbol>();

/** The conversation, while its customer waits for the bot's answer. */
const waitingIn = async (tx: Tx, conversationId: string) => {
  const [row] = await tx
    .select({
      integration: { id: integrations.id, kind: integrations.kind, config: integrations.config },
      conversation: {
        id: conversations.id,
        externalId: conversations.externalId,
        customerId: conversations.customerId,
      },
    })
    .from(conversations)
    .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.operator, 'bot'),
        eq(conversations.customerRespondedLast, true),
      ),
    );

  return row ?? null;
};

/**
 * Shows the customer that an answer is on its way, until the bot answers, a person takes the
 * conversation or they write again, which shows it anew. Never fails: an answer needs no dots.
 */
export const showTyping = async (orgId: string, conversationId: string) => {
  const turn = Symbol(conversationId);
  const until = Date.now() + LONGEST_MS;

  const keepShowing = async (typing: Typing): Promise<void> => {
    await typing.show();
    await setTimeout(typing.everyMs, undefined, { ref: false });

    if (turns.get(conversationId) !== turn || Date.now() > until) return;

    if (await withOrg(orgId, (tx) => waitingIn(tx, conversationId))) await keepShowing(typing);
  };

  turns.set(conversationId, turn);

  try {
    const typing = await withOrg(orgId, async (tx) => {
      const waiting = await waitingIn(tx, conversationId);

      if (!waiting) return null;

      const adapter = ADAPTERS.get(waiting.integration.kind);

      return (await adapter?.typing?.(tx, { orgId, ...waiting })) ?? null;
    });

    if (typing) await keepShowing(typing);
  } catch (error) {
    logger.warn({ err: error, orgId, conversationId }, 'could not show the customer typing');
  } finally {
    if (turns.get(conversationId) === turn) turns.delete(conversationId);
  }
};

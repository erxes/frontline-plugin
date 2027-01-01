import { ORPCError } from '@orpc/server';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { refusedByCore } from '#/core.ts';
import type { Tx } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { addBotMessage } from './operator.ts';

/** How the note the team gets when an agent gave no answer starts. */
const FAILED_NOTE = 'The agent gave no answer, so a person needs to reply: ';

/** What the customer reads when the agent gave no answer: it promises a person and no time. */
const PERSON_REPLIES = {
  en: 'A person from our team will reply to you here.',
  mn: 'Манай ажилтан танд энд хариулна.',
};

/** Why core did not take a message, in plain words: its own when it refused it. */
export const refusalOf = (error: unknown) =>
  error instanceof ORPCError && refusedByCore(error)
    ? error.message
    : 'The AI service could not be reached.';

/**
 * Tells the team in an internal note why the agent gave no answer, and with `toCustomer` the
 * customer that a person will reply, in the integration's language when it has one. The customer
 * still waits for that person. Both take their id from the customer's latest message, so a
 * repeated delivery, or an agent that takes the conversation back and fails again, adds nothing.
 */
export const tellOfFailure = async (
  tx: Tx,
  orgId: string,
  conversation: { id: string; customerId: string },
  { reason, toCustomer }: { reason: string; toCustomer: boolean },
) => {
  const [asked] = await tx
    .select({
      id: messages.id,
      language: sql<string | null>`${integrations.config} ->> 'language'`,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
    .where(and(eq(messages.conversationId, conversation.id), isNotNull(messages.customerId)))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);

  if (!asked) return;

  await tx
    .insert(messages)
    .values({
      id: `${asked.id}-failed`,
      orgId,
      conversationId: conversation.id,
      content: `${FAILED_NOTE}${reason}`,
      internal: true,
    })
    .onConflictDoNothing();

  if (toCustomer)
    await addBotMessage(
      tx,
      orgId,
      conversation,
      asked.language === 'mn' ? PERSON_REPLIES.mn : PERSON_REPLIES.en,
      { id: `${asked.id}-person`, answers: false },
    );
};

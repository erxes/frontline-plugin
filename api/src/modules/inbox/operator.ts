import type { AgentBlock } from '@erxes/core-contract';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '#/db/client.ts';
import { type CONVERSATION_OPERATORS, conversations, integrations, messages } from '#/db/inbox.ts';
import { ADAPTERS } from './adapters.ts';
import { ANSWERED, waitEnded } from './replyClock.ts';
import { autoAssign } from './replies.ts';
import { queueSend } from './post.ts';
import { inOrder } from '../integrations/provider.ts';
import { signalConversations } from './shared.ts';

/** What the customer reads when a person takes the conversation over from the bot. */
const HAND_OFF_MESSAGE = 'A person from the team will answer you here.';

type Target = { id: string; customerId: string };

/**
 * Adds a message from neither the customer nor a member (the bot) to a conversation and sends
 * it like a reply: queued for the adapter's `send`, or delivered on commit. An `id` or
 * `externalId` the caller derives from what it answers makes a retry add nothing. A message that `answers` the customer stops their wait; a
 * hand-off doesn't, as they still wait for the person. A core agent's answer carries the `blocks`
 * it showed below it. Returns false when it is already there.
 */
export const addBotMessage = async (
  tx: Tx,
  orgId: string,
  conversation: Target,
  content: string,
  {
    id,
    externalId,
    answers = true,
    blocks = [],
  }: { id?: string; externalId?: string; answers?: boolean; blocks?: AgentBlock[] } = {},
) => {
  const [integration] = await tx
    .select({ kind: integrations.kind })
    .from(conversations)
    .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
    .where(eq(conversations.id, conversation.id));

  const queued = Boolean(ADAPTERS.get(integration?.kind ?? '')?.send);

  const [message] = await tx
    .insert(messages)
    .values({
      id,
      orgId,
      conversationId: conversation.id,
      content,
      blocks,
      externalId,
      deliveryStatus: queued ? 'queued' : 'sent',
      ...(answers && waitEnded(conversation.id)),
    })
    .onConflictDoNothing()
    .returning({ id: messages.id, createdAt: messages.createdAt });

  if (!message) return false;

  await tx
    .update(conversations)
    .set({
      content,
      messageCount: sql`${conversations.messageCount} + 1`,
      lastMessageAt: message.createdAt,
      ...(answers && { customerRespondedLast: false, ...ANSWERED }),
    })
    .where(eq(conversations.id, conversation.id));

  if (queued) await queueSend(tx, orgId, message.id, message.id);

  return true;
};

/** Whether the customer already read last that a person will answer. */
const knowsOfPerson = async (tx: Tx, conversationId: string) => {
  const [last] = await tx
    .select({ content: messages.content })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.internal, false)))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);

  return last?.content === HAND_OFF_MESSAGE;
};

/**
 * Hands the conversations to a person, so automations stop answering them, or back to the bot.
 * A handover tells the customer, once until someone writes again. Conversations already with that operator are left alone.
 */
export const setOperatorOf = async (
  tx: Tx,
  orgId: string,
  rows: (Target & { operator: string })[],
  operator: (typeof CONVERSATION_OPERATORS)[number],
) => {
  const changed = rows.filter((row) => row.operator !== operator);

  if (changed.length === 0) return;

  await tx
    .update(conversations)
    .set({ operator })
    .where(
      inArray(
        conversations.id,
        changed.map((row) => row.id),
      ),
    );

  if (operator === 'person')
    await inOrder(changed, async (row) => {
      if (await knowsOfPerson(tx, row.id)) return;

      await addBotMessage(tx, orgId, row, HAND_OFF_MESSAGE, { answers: false });
    });

  await signalConversations(tx, orgId, changed);
};

/**
 * Hands the conversations to a person, as `setOperatorOf` does, and to an available member
 * when their channel assigns automatically.
 */
export const handToPerson = async (
  tx: Tx,
  orgId: string,
  rows: (Target & { operator: string })[],
) => {
  await setOperatorOf(tx, orgId, rows, 'person');
  await autoAssign(
    tx,
    orgId,
    rows.map((row) => row.id),
  );
};

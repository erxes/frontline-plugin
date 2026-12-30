import type { AgentBlock } from '@erxes/core-contract';
import { eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '#/db/client.ts';
import { type CONVERSATION_OPERATORS, conversations, integrations, messages } from '#/db/inbox.ts';
import { metaText } from '../integrations/providers/metaText.ts';
import { ADAPTERS } from './adapters.ts';
import { agentAnswered, personSteppedIn } from './agentSessions.ts';
import { ANSWERED, waitEnded } from './replyClock.ts';
import { autoAssign } from './replies.ts';
import { queueSend } from './post.ts';
import { signalConversations } from './shared.ts';

type Target = { id: string; customerId: string };

/**
 * Adds a message from neither the customer nor a member (the bot) to a conversation and sends
 * it like a reply: queued for the adapter's `send`, or delivered on commit. An `id` or
 * `externalId` the caller derives from what it answers makes a retry add nothing. A message that `answers` the customer stops their wait; an
 * away message doesn't, as they still wait for the person. A core agent's answer carries the `blocks`
 * it showed below it, and `byPerson` says a member sent it. Returns false when it is already there.
 */
export const addBotMessage = async (
  tx: Tx,
  orgId: string,
  conversation: Target,
  content: string,
  {
    id,
    externalId,
    agentId,
    byPerson = false,
    answers = true,
    blocks = [],
  }: {
    agentId?: string;
    byPerson?: boolean;
    id?: string;
    externalId?: string;
    answers?: boolean;
    blocks?: AgentBlock[];
  } = {},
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
      providerData: agentId ? { agentId } : null,
      deliveryStatus: queued ? 'queued' : 'sent',
      ...(answers && waitEnded(conversation.id)),
    })
    .onConflictDoNothing()
    .returning({ id: messages.id, createdAt: messages.createdAt });

  if (!message) return false;

  await tx
    .update(conversations)
    .set({
      // The list's preview reads a core agent's markdown as plain text.
      content: agentId ? metaText(content) : content,
      messageCount: sql`${conversations.messageCount} + 1`,
      lastMessageAt: message.createdAt,
      ...(answers && { customerRespondedLast: false, ...ANSWERED }),
    })
    .where(eq(conversations.id, conversation.id));

  if (agentId)
    await agentAnswered(tx, orgId, { conversationId: conversation.id, agentId, byPerson });

  if (queued) await queueSend(tx, orgId, message.id, message.id);

  return true;
};

/**
 * Hands the conversations to a person, so automations stop answering them, or back to the bot.
 * The customer gets no message about it. Conversations already with that operator are left alone.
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
    await personSteppedIn(
      tx,
      changed.map((row) => row.id),
    );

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

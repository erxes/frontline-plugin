import { AgentBlock } from '@erxes/core-contract';
import { ORPCError } from '@orpc/server';
import { eq, getTableColumns, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { agentDrafts } from '#/db/agentDrafts.ts';
import type { Tx } from '#/db/client.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { reads, writes } from '#/orpc.ts';
import { refuseSupport } from '../support.ts';
import { addBotMessage } from './operator.ts';
import {
  conversationById,
  conversationsFor,
  signalConversations,
  signalMembers,
} from './shared.ts';

const AgentDraft = createSelectSchema(agentDrafts, { blocks: () => z.array(AgentBlock) }).omit({
  orgId: true,
});

/** The row without `org_id`, which the caller already knows. */
const { orgId: _orgId, ...draftColumns } = getTableColumns(agentDrafts);

type Drafted = { conversationId: string; agentId: string };

/**
 * Keeps a shadow agent's answer as the conversation's draft, in place of an older one, and tells
 * the members. A hand-off core delivered before this answer keeps its reason; an older one goes.
 */
export const saveDraft = async (
  tx: Tx,
  orgId: string,
  draft: Drafted & { content: string; blocks: AgentBlock[] },
) => {
  await tx
    .insert(agentDrafts)
    .values({ orgId, ...draft })
    .onConflictDoUpdate({
      target: [agentDrafts.orgId, agentDrafts.conversationId],
      set: {
        agentId: draft.agentId,
        content: draft.content,
        blocks: draft.blocks,
        handedOffReason: sql`case when ${agentDrafts.content} = '' then ${agentDrafts.handedOffReason} end`,
        createdAt: sql`now()`,
      },
    });

  await signalMembers(tx, orgId, [draft.conversationId]);
};

/** Notes on the conversation's draft why its shadow agent would hand it to a person. */
export const noteDraftHandOff = async (
  tx: Tx,
  orgId: string,
  draft: Drafted & { handedOffReason: string },
) => {
  await tx
    .insert(agentDrafts)
    .values({ orgId, ...draft })
    .onConflictDoUpdate({
      target: [agentDrafts.orgId, agentDrafts.conversationId],
      set: { handedOffReason: draft.handedOffReason },
    });

  await signalMembers(tx, orgId, [draft.conversationId]);
};

/** Drops the conversation's draft, as a member answered it; whether there was one. */
export const clearDraft = async (tx: Tx, conversationId: string) => {
  const dropped = await tx
    .delete(agentDrafts)
    .where(eq(agentDrafts.conversationId, conversationId))
    .returning();

  return dropped[0];
};

const Input = z.object({ id: z.string() });

/** What the conversation's shadow agent would answer, or null. */
const agentDraft = reads(PERMISSIONS.inboxView)
  .route({ summary: "Get the answer a conversation's shadow AI agent drafted, if any" })
  .input(Input)
  .output(AgentDraft.nullable())
  .handler(async ({ input, context: { tx, member } }) => {
    await conversationById(tx, member, input.id);

    const [draft] = await tx
      .select(draftColumns)
      .from(agentDrafts)
      .where(eq(agentDrafts.conversationId, input.id));

    return draft ?? null;
  });

/** Drops the conversation's draft unsent. */
const dismissAgentDraft = writes(PERMISSIONS.inboxView)
  .route({ summary: "Dismiss the answer a conversation's shadow AI agent drafted" })
  .input(Input)
  .output(z.object({ dismissed: z.boolean() }))
  .handler(async ({ input, context: { tx, member } }) => {
    await conversationsFor(tx, member, [input.id]);

    const dropped = await clearDraft(tx, input.id);

    if (dropped) await signalMembers(tx, member.orgId, [input.id]);

    return { dismissed: Boolean(dropped) };
  });

/**
 * Sends the draft to the customer as the agent's answer, with the cards it showed, as an agent on
 * autopilot would have, and drops it.
 */
const sendAgentDraft = writes(PERMISSIONS.inboxView)
  .route({ summary: "Send the answer a conversation's shadow AI agent drafted to the customer" })
  .input(Input)
  .output(z.object({ sent: z.boolean() }))
  .handler(async ({ input, context: { tx, member } }) => {
    refuseSupport(member);

    const [conversation] = await conversationsFor(tx, member, [input.id]);
    const draft = await clearDraft(tx, input.id);

    if (!conversation || !draft)
      throw new ORPCError('NOT_FOUND', { message: 'No draft to send in this conversation' });

    if (!draft.content.trim() && draft.blocks.length === 0)
      throw new ORPCError('BAD_REQUEST', { message: 'The draft has nothing to send' });

    const sent = await addBotMessage(tx, member.orgId, conversation, draft.content, {
      id: draft.id,
      blocks: draft.blocks,
      agentId: draft.agentId,
      byPerson: true,
    });

    await signalConversations(tx, member.orgId, [conversation]);

    return { sent };
  });

export const agentDraftProcedures = { agentDraft, dismissAgentDraft, sendAgentDraft };

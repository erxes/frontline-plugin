import {
  AgentBlock,
  AgentFailed,
  AgentFinished,
  AgentHandedOff,
  PluginAgentFailed,
  PluginAgentFinished,
  PluginAgentHandedOff,
} from '@erxes/core-contract';
import type { DeliveredEvent } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { AGENT_EVENTS, core, CUSTOMER_AGENT, OWN_AGENT_EVENTS } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { agents } from '#/db/agents.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { logger } from '#/logger.ts';
import { reads, writes } from '#/orpc.ts';
import { sourcesOf } from '../agents/agents.ts';
import { ADAPTERS } from './adapters.ts';
import { holdConnection, integrationConnected } from './shownIn.ts';
import { integrationFor } from './integrations.ts';
import { takeOver } from './assign.ts';
import { addBotMessage, handToPerson } from './operator.ts';
import { signalConversations } from './shared.ts';
import { showTyping } from './typing.ts';

/** The conversation `key` names, locked, while its integration's agent is `agentId`. */
const conversationOf = async (tx: Tx, { agentId, key }: { agentId: string; key: string }) => {
  const [row] = await tx
    .select({
      id: conversations.id,
      customerId: conversations.customerId,
      operator: conversations.operator,
      assignedAt: conversations.assignedAt,
    })
    .from(conversations)
    .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
    .where(and(holdConnection, eq(conversations.id, key), eq(integrations.agentId, agentId)))
    .for('update', { of: conversations });

  return row ?? null;
};

/** That conversation while the bot still answers it; null once a person took it. */
const answeredBy = async (tx: Tx, named: { agentId: string; key: string }) => {
  const conversation = await conversationOf(tx, named);

  return conversation?.operator === 'bot' ? conversation : null;
};

/** How the note an agent leaves the team when it hands a conversation off starts. */
const HAND_OFF_NOTE = 'The agent handed this conversation to a person: ';

/** Whether the agent's own hand-off is the last thing that happened in the conversation. */
const justHandedOff = async (tx: Tx, conversation: { id: string; assignedAt: Date | null }) => {
  const [last] = await tx
    .select({
      content: messages.content,
      internal: messages.internal,
      userId: messages.userId,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(eq(messages.conversationId, conversation.id))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);

  return (
    last !== undefined &&
    last.internal &&
    last.userId === null &&
    last.content.startsWith(HAND_OFF_NOTE) &&
    (conversation.assignedAt === null || conversation.assignedAt < last.createdAt)
  );
};

/**
 * The agent of the conversation's integration, while the bot still answers the conversation:
 * whether it is frontline's, or still core's until `modules/agents/copy.ts` copies it, and
 * whether it would act for a customer other than `customerId`, the sender known for sure. The
 * first such customer is whom it acts for in the conversation from then on.
 */
const agentOf = (orgId: string, conversationId: string, customerId: string | null) =>
  withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({
        agentId: integrations.agentId,
        ownId: agents.id,
        portalId: agents.portalId,
        actsFor: conversations.agentCustomerId,
      })
      .from(conversations)
      .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
      .leftJoin(agents, eq(agents.id, integrations.agentId))
      .where(
        and(
          integrationConnected,
          eq(conversations.id, conversationId),
          eq(conversations.operator, 'bot'),
        ),
      );

    if (!row?.agentId) return null;

    const own = row.ownId !== null;

    if (own && customerId && !row.actsFor)
      await tx
        .update(conversations)
        .set({ agentCustomerId: customerId })
        .where(and(eq(conversations.id, conversationId), isNull(conversations.agentCustomerId)));

    return {
      agentId: row.agentId,
      own,
      forAnother: row.portalId !== null && row.actsFor !== null && row.actsFor !== customerId,
    };
  });

/** The agent will not answer: a person takes the conversation. */
const handOff = (orgId: string, { agentId, key }: { agentId: string; key: string }) =>
  withOrg(orgId, async (tx) => {
    const conversation = await answeredBy(tx, { agentId, key });

    if (conversation) await handToPerson(tx, orgId, [conversation]);
  });

/** Why a message never reached its agent, for the log. */
class NotTheirs extends Error {}

const submit = (
  orgId: string,
  agent: { agentId: string; own: boolean; forAnother: boolean },
  message: { id: string; conversationId: string; content: string },
  customerId: string | null,
) => {
  const { agents: engine } = core.forOrg(orgId);
  const sent = { text: message.content, requestId: message.id };

  if (!agent.own)
    return engine.submit({
      ...sent,
      id: agent.agentId,
      key: message.conversationId,
      ...(customerId && { customerId }),
    });

  if (agent.forAnother) return Promise.reject(new NotTheirs('the agent acts for another customer'));

  return engine.pluginSubmit({
    ...sent,
    key: CUSTOMER_AGENT,
    instance: agent.agentId,
    conversation: message.conversationId,
  });
};

/**
 * Gives a customer's message to the agent of its conversation's integration, after the message
 * committed. The conversation id is core's key for it and the message id makes a retry land
 * once. `customerId` goes when the sender is known for sure, such as a visitor the website signed
 * in or a Meta account, so an agent with a portal acts for them, and only for them. The answer
 * comes back as an event (`onAgentEvent`); when core refuses the message, a person takes the
 * conversation.
 */
export const submitToAgent = async (
  orgId: string,
  message: { id: string; conversationId: string; content: string },
  customerId: string | null,
  context?: () => Promise<string>,
) => {
  if (!message.content) return;

  const agent = await agentOf(orgId, message.conversationId, customerId);

  if (!agent) return;

  const { agentId } = agent;

  if (!agent.forAnother) void showTyping(orgId, message.conversationId);

  const prefix = context && !agent.forAnother ? await context() : '';

  const content =
    prefix.length + message.content.length <= 20_000 ? prefix + message.content : message.content;

  await submit(orgId, agent, { ...message, content }, customerId).catch((error: unknown) => {
    logger.error(
      {
        err: error,
        orgId,
        agentId,
        conversationId: message.conversationId,
        messageId: message.id,
      },
      'the agent did not take the message; a person takes the conversation',
    );

    return handOff(orgId, { agentId, key: message.conversationId });
  });
};

/**
 * An answer's blocks as this build reads them. One whose kind is newer than this build's contract
 * is left out, so the answer and the other blocks still post.
 */
const Blocks = z.array(z.unknown()).transform((blocks) =>
  blocks.flatMap((block) => {
    const parsed = AgentBlock.safeParse(block);

    return parsed.success ? [parsed.data] : [];
  }),
);

/** The conversation one of frontline's own agents ran in, named as a core agent's event names it. */
const asCore = <T extends { instance: string; conversation: string }>(event: T) => ({
  ...event,
  agentId: event.instance,
  key: event.conversation,
});

// What core says of a message an agent got, one of core's or frontline's own.
const Finished = z.union([
  AgentFinished.extend({ blocks: Blocks }),
  PluginAgentFinished.extend({ blocks: Blocks }).transform(asCore),
]);

const Failed = z.union([AgentFailed, PluginAgentFailed.transform(asCore)]);

const HandedOff = z.union([AgentHandedOff, PluginAgentHandedOff.transform(asCore)]);

/**
 * Posts the agent's answer, with the blocks it showed below it, into its conversation as the bot,
 * and tells the inbox and the customer: the messenger's visitor reads it, and an integration
 * that sends replies queues it for its adapter. The message takes the event's id, so a repeated
 * delivery of the event adds nothing even after the send gave the message the provider's id.
 * Nor does an answer to a conversation a person took meanwhile. Core may deliver the agent's
 * hand-off before the answer it handed off with, which then posts too, and the conversation stays
 * with people. Returns whether it posted.
 */
const postAnswer = (orgId: string, eventId: string, finished: z.output<typeof Finished>) =>
  withOrg(orgId, async (tx) => {
    if (!finished.answer.trim() && finished.blocks.length === 0) return false;

    const conversation = await conversationOf(tx, finished);

    if (!conversation) return false;

    if (conversation.operator === 'person' && !(await justHandedOff(tx, conversation)))
      return false;

    const posted = await addBotMessage(tx, orgId, conversation, finished.answer, {
      id: eventId,
      blocks: finished.blocks,
      agentId: finished.agentId,
    });

    if (posted) await signalConversations(tx, orgId, [conversation]);

    return posted;
  });

/**
 * The agent gave the conversation to a person: a person takes it, and the team reads why in an
 * internal note. The customer reads the agent's own line in its answer. The note takes the event's id and the change needs the bot to still have the
 * conversation, so a repeated delivery adds nothing. Returns whether it handed the conversation off.
 */
const handedOff = (orgId: string, eventId: string, event: z.output<typeof HandedOff>) =>
  withOrg(orgId, async (tx) => {
    const conversation = await answeredBy(tx, event);

    if (!conversation) return false;

    await takeOver(tx, [conversation.id]);
    await tx
      .insert(messages)
      .values({
        id: eventId,
        orgId,
        conversationId: conversation.id,
        content: `${HAND_OFF_NOTE}${event.reason}`,
        internal: true,
      })
      .onConflictDoNothing();
    await signalConversations(tx, orgId, [conversation]);

    return true;
  });

/** Acts on what core says of a message the plugin gave an agent; other events pass by. */
export const onAgentEvent = async ({ id, type, organizationId, data }: DeliveredEvent) => {
  if (type === AGENT_EVENTS.handedOff || type === OWN_AGENT_EVENTS.handedOff) {
    const event = HandedOff.parse(data.payload);
    const handed = await handedOff(organizationId, id, event);

    logger.info(
      { eventId: id, orgId: organizationId, conversationId: event.key, handed },
      'the agent handed the conversation to a person',
    );
  }

  if (type === AGENT_EVENTS.finished || type === OWN_AGENT_EVENTS.finished) {
    const finished = Finished.parse(data.payload);
    const posted = await postAnswer(organizationId, id, finished);

    logger.info(
      { eventId: id, orgId: organizationId, conversationId: finished.key, posted },
      'the agent answered',
    );
  }

  if (type === AGENT_EVENTS.failed || type === OWN_AGENT_EVENTS.failed) {
    const failed = Failed.parse(data.payload);

    logger.warn(
      {
        orgId: organizationId,
        agentId: failed.agentId,
        conversationId: failed.key,
        reason: failed.reason,
      },
      'the agent gave no answer; a person takes the conversation',
    );

    await handOff(organizationId, failed);
  }
};

const reviewAgent = reads(PERMISSIONS.channelView)
  .route({ summary: 'Review the sources of an agent before it answers this integration' })
  .input(z.object({ id: z.string(), agentId: z.string() }))
  .output(
    z.object({
      name: z.string(),
      web: z.boolean(),
      sources: z.array(z.string()),
      reviewed: z.string(),
    }),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    await integrationFor(tx, member, input.id);

    return sourcesOf(tx, input.agentId);
  });

/**
 * The agent that answers the integration's conversations while the bot has them, or none with
 * null, for a member who may change it.
 */
const setAgent = writes(PERMISSIONS.channelView)
  .route({
    summary:
      "Pick the AI agent that answers an integration's conversations while the bot has them, or none, and how long a customer waits on a person before it answers again",
  })
  .input(
    z
      .object({
        id: z.string(),
        agentId: z.string().min(1).nullable().optional(),
        reviewed: z.string().optional(),
        /** Minutes a customer waits on a person before the agent answers again; null never. */
        takeBackMinutes: z.number().int().min(5).max(43_200).nullable().optional(),
      })
      .refine(
        (input) => input.agentId !== undefined || input.takeBackMinutes !== undefined,
        'Send agentId, takeBackMinutes or both',
      ),
  )
  .output(
    z.object({
      id: z.string(),
      agentId: z.string().nullable(),
      takeBackMinutes: z.number().nullable(),
    }),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    const row = await integrationFor(tx, member, input.id);

    // A kind that takes notes only, such as calls, has no one at the other end to answer.
    if (ADAPTERS.get(row.kind)?.notesOnly)
      throw new ORPCError('BAD_REQUEST', {
        message: 'An agent answers chats and email, not calls or imported history',
      });

    if (input.agentId && (await sourcesOf(tx, input.agentId)).reviewed !== input.reviewed)
      throw new ORPCError('CONFLICT', {
        message: 'Review the current agent sources before enabling answers.',
      });

    const [saved] = await tx
      .update(integrations)
      .set({ agentId: input.agentId, agentTakeBackMinutes: input.takeBackMinutes })
      .where(and(eq(integrations.id, input.id), holdConnection))
      .returning({
        id: integrations.id,
        agentId: integrations.agentId,
        takeBackMinutes: integrations.agentTakeBackMinutes,
      });

    if (!saved) throw new ORPCError('NOT_FOUND');

    return saved;
  });

export const integrationAgentProcedures = { reviewAgent, setAgent };

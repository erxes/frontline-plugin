import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, desc, eq, exists, gte, inArray, lte, notExists, sql } from 'drizzle-orm';
import { z } from 'zod';
import { agentEvalCases, type EvalCheck } from '#/db/agentEvals.ts';
import type { Tx } from '#/db/client.ts';
import { conversations, messages } from '#/db/inbox.ts';
import { conversationById } from '#/modules/inbox/shared.ts';
import { conversationSeenBy } from '#/modules/inbox/shownIn.ts';
import { reads, writes } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { CaseFields, insertCases } from './evals.ts';

/** How many messages from the start of a conversation a case reads. */
const MESSAGES_READ = 30;

/** The longest answer a case that expects one allows at first. */
const STARTER_MAX_CHARS = 800;

const TITLE_CHARS = 80;

const TEXT_MAX = 10_000;

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** An IBAN such as MN12 0005 0050 0012 3456. */
const IBAN = /\b[A-Z]{2}\d{2}(?:[ -]?\d){10,30}\b/g;

/** Digits in a run, with spaces, dashes or brackets between them: a phone, card or account. */
const DIGITS = /\+?\(?\d[\d ()-]*\d/g;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `text` with emails, phone numbers (8 to 11 digits, as Mongolia's 8) and card or account numbers
 * (12 digits or more) masked as `[EMAIL]`, `[PHONE]` and `[ACCOUNT]`. Dates stay.
 */
const scrub = (text: string) =>
  text
    .replace(EMAIL, '[EMAIL]')
    .replace(IBAN, '[ACCOUNT]')
    .replace(DIGITS, (found) => {
      const digits = found.replace(/\D/g, '').length;

      if (DATE.test(found.trim())) return found;

      if (digits >= 12) return '[ACCOUNT]';

      return digits >= 8 ? '[PHONE]' : found;
    });

type Read = { conversationId: string; content: string; customer: boolean; member: boolean };

/**
 * A case from a conversation's first messages: what the customer wrote before anyone answered,
 * and the member's reply until the customer wrote again, both scrubbed. A bot's message before
 * the member's reply means the agent gave the conversation up, so the case expects a handoff.
 * Undefined when the customer wrote nothing first.
 */
const caseOf = (conversationId: string, read: Read[]) => {
  const firstReply = read.findIndex((message) => message.member);
  const opening = firstReply === -1 ? read : read.slice(0, firstReply);
  const asked = opening.filter((message) => message.customer).map(({ content }) => content);

  if (asked.length === 0) return undefined;

  const answered = firstReply === -1 ? [] : read.slice(firstReply);
  const nextAsk = answered.findIndex((message) => message.customer);
  const reply = (nextAsk === -1 ? answered : answered.slice(0, nextAsk)).filter((m) => m.member);
  const handedOff = opening.some((message) => !message.customer && !message.member);
  const customerMessage = scrub(asked.join('\n')).slice(0, TEXT_MAX);

  const checks: EvalCheck[] = handedOff
    ? [{ type: 'must_handoff' }]
    : [{ type: 'must_not_handoff' }, { type: 'max_chars', value: STARTER_MAX_CHARS }];

  return {
    sourceConversationId: conversationId,
    title: customerMessage.replace(/\s+/g, ' ').slice(0, TITLE_CHARS),
    customerMessage,
    referenceAnswer:
      reply.length > 0
        ? scrub(reply.map(({ content }) => content).join('\n')).slice(0, TEXT_MAX)
        : null,
    expectedOutcome: handedOff ? ('handoff' as const) : ('answer' as const),
    checks,
  };
};

/** The cases of `ids`' conversations, by id: their first messages read with `caseOf`. */
const casesOf = async (tx: Tx, ids: string[]) => {
  const numbered = tx.$with('numbered').as(
    tx
      .select({
        conversationId: messages.conversationId,
        content: messages.content,
        customer: sql<boolean>`${messages.customerId} is not null`.as('customer'),
        member: sql<boolean>`${messages.userId} is not null`.as('member'),
        at: sql<number>`row_number() over (
          partition by ${messages.conversationId} order by ${messages.createdAt}, ${messages.id}
        )`.as('at'),
      })
      .from(messages)
      .where(
        and(
          inArray(messages.conversationId, ids),
          eq(messages.internal, false),
          sql`btrim(${messages.content}) <> ''`,
        ),
      ),
  );

  const read = await tx
    .with(numbered)
    .select()
    .from(numbered)
    .where(lte(numbered.at, MESSAGES_READ))
    .orderBy(numbered.conversationId, numbered.at);

  return new Map(
    ids.map((id) => [
      id,
      caseOf(
        id,
        read.filter((message) => message.conversationId === id),
      ),
    ]),
  );
};

/** A message of the conversation's, said to the customer with words in it, from whom `by` picks. */
const said = (by: 'customer' | 'member') =>
  exists(
    sql`(select 1 from ${messages} said where said.conversation_id = ${conversations.id}
      and not said.internal and btrim(said.content) <> ''
      and ${by === 'customer' ? sql`said.customer_id` : sql`said.user_id`} is not null)`,
  );

const MineInput = z.object({
  /** Leaves out the conversations this agent already has as cases. */
  agentId: z.string().optional(),
  integrationId: z.string().optional(),
  channelId: z.string().optional(),
  limit: z.number().int().min(1).max(50).default(20),
  days: z.number().int().min(1).max(90).default(30),
});

const Candidate = CaseFields.extend({
  sourceConversationId: z.string(),
  integrationId: z.string(),
  channelId: z.string(),
  resolvedAt: z.date().nullable(),
});

/** The latest resolved conversations the member sees where a customer asked and a member answered. */
const resolvedAsked = (tx: Tx, member: PluginMember, input: z.output<typeof MineInput>) =>
  tx
    .select({
      id: conversations.id,
      integrationId: conversations.integrationId,
      channelId: conversations.channelId,
      resolvedAt: conversations.resolvedAt,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.status, 'resolved'),
        gte(conversations.resolvedAt, new Date(Date.now() - input.days * 86_400_000)),
        conversationSeenBy(member),
        input.integrationId ? eq(conversations.integrationId, input.integrationId) : undefined,
        input.channelId ? eq(conversations.channelId, input.channelId) : undefined,
        said('customer'),
        said('member'),
        input.agentId
          ? notExists(
              tx
                .select({ id: agentEvalCases.id })
                .from(agentEvalCases)
                .where(
                  and(
                    eq(agentEvalCases.agentId, input.agentId),
                    eq(agentEvalCases.sourceConversationId, conversations.id),
                  ),
                ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(conversations.resolvedAt), desc(conversations.id))
    .limit(input.limit);

/**
 * Eval cases from the member's past chats: each resolved conversation's opening question and the
 * member's answer, scrubbed, with a starting outcome and checks. Nothing is kept until
 * `createCases`.
 */
const mine = reads(PERMISSIONS.integrationManage)
  .route({ summary: 'Suggest eval cases from resolved conversations a member answered' })
  .input(MineInput)
  .output(z.array(Candidate))
  .handler(async ({ input, context: { tx, member } }) => {
    const found = await resolvedAsked(tx, member, input);

    const cases = await casesOf(
      tx,
      found.map(({ id }) => id),
    );

    return found.flatMap(({ id, ...conversation }) => {
      const mined = cases.get(id);

      return mined?.referenceAnswer ? [{ ...mined, ...conversation }] : [];
    });
  });

/** Saves a conversation the member sees as one of the agent's eval cases. */
const addFromConversation = writes(PERMISSIONS.integrationManage)
  .route({ summary: "Save a conversation's opening question as one of an agent's eval cases" })
  .input(z.object({ agentId: z.string(), conversationId: z.string() }))
  .output(z.object({ id: z.string() }))
  .handler(async ({ input, context: { tx, member } }) => {
    await conversationById(tx, member, input.conversationId);

    const mined = (await casesOf(tx, [input.conversationId])).get(input.conversationId);

    if (!mined)
      throw new ORPCError('BAD_REQUEST', { message: 'The customer has asked nothing here yet' });

    const [added] = await insertCases(tx, member, input.agentId, [mined]);

    if (!added)
      throw new ORPCError('CONFLICT', { message: "It is one of this agent's eval cases already" });

    return { id: added.id };
  });

export const evalMineProcedures = { mine, addFromConversation };

import { and, eq, exists, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { agentSessions } from '#/db/agentSessions.ts';
import type { Tx } from '#/db/client.ts';
import { conversations } from '#/db/inbox.ts';

/** How long after the agent's last answer a silent conversation counts as over. */
export const AGENT_QUIET = sql`interval '24 hours'`;

const recent = gt(agentSessions.lastAnsweredAt, sql`now() - ${AGENT_QUIET}`);

/**
 * The agent `agentId` answered the conversation, which the caller holds locked: its session goes
 * on, or a new one starts. `byPerson` says a member sent the answer; one a person already has
 * counts as theirs too, such as the last words of an agent that handed it off.
 */
export const agentAnswered = async (
  tx: Tx,
  orgId: string,
  {
    conversationId,
    agentId,
    byPerson,
  }: { conversationId: string; agentId: string; byPerson: boolean },
) => {
  const [conversation] = await tx
    .select({ operator: conversations.operator })
    .from(conversations)
    .where(eq(conversations.id, conversationId));

  const person = byPerson || conversation?.operator === 'person' ? sql`now()` : null;

  const going = await tx
    .update(agentSessions)
    .set({
      lastAnsweredAt: sql`now()`,
      ...(person && { personAt: sql`coalesce(${agentSessions.personAt}, ${person})` }),
    })
    .where(
      and(
        eq(agentSessions.conversationId, conversationId),
        isNull(agentSessions.resolvedAt),
        recent,
      ),
    )
    .returning({ id: agentSessions.id });

  if (going.length === 0)
    await tx.insert(agentSessions).values({ orgId, conversationId, agentId, personAt: person });
};

/**
 * A person stepped into the conversations. A session that is over stays as it ended, unless its
 * conversation is still resolved: then the member goes on with that same exchange.
 */
export const personSteppedIn = async (tx: Tx, conversationIds: string[]) => {
  const stillResolved = tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(eq(conversations.id, agentSessions.conversationId), eq(conversations.status, 'resolved')),
    );

  await tx
    .update(agentSessions)
    .set({ personAt: sql`now()` })
    .where(
      and(
        inArray(agentSessions.conversationId, conversationIds),
        isNull(agentSessions.personAt),
        recent,
        or(isNull(agentSessions.resolvedAt), exists(stillResolved)),
      ),
    );
};

/** A member resolved the conversations, which ends their sessions. */
export const endSessions = async (tx: Tx, conversationIds: string[]) => {
  await tx
    .update(agentSessions)
    .set({ resolvedAt: sql`now()` })
    .where(
      and(inArray(agentSessions.conversationId, conversationIds), isNull(agentSessions.resolvedAt)),
    );
};

/** A member reopened the conversations: what the resolving ended goes on. */
export const resumeSessions = async (tx: Tx, conversationIds: string[]) => {
  await tx
    .update(agentSessions)
    .set({ resolvedAt: null })
    .where(
      and(
        inArray(agentSessions.conversationId, conversationIds),
        isNotNull(agentSessions.resolvedAt),
        recent,
      ),
    );
};

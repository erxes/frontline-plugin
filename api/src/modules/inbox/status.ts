import type { PluginMember } from '@erxes/plugin-sdk';
import { inArray, sql } from 'drizzle-orm';
import { CONVERSATION_EVENTS } from '#/core.ts';
import type { Tx } from '#/db/client.ts';
import { type CONVERSATION_STATUSES, conversations, integrations } from '#/db/inbox.ts';
import { ANSWERED } from './replyClock.ts';
import { onAutopilot } from './rollout.ts';
import { publishConversationEvents, signalConversations } from './shared.ts';
import { holdConnection } from './shownIn.ts';

type Status = (typeof CONVERSATION_STATUSES)[number];

/** The agent, when the conversation's integration has one on autopilot; else whoever answers it now. */
const agentAnswersNext = sql<string>`case when exists (
    select 1 from ${integrations}
    where ${integrations.id} = ${conversations.integrationId} and ${onAutopilot} and ${holdConnection}
  ) then 'bot' else ${conversations.operator} end`;

/**
 * Moves the locked conversations to a status for the member. Resolving stamps who and when;
 * reopening clears it.
 */
export const moveToStatus = async (
  tx: Tx,
  member: PluginMember,
  rows: { id: string; customerId: string; status: Status }[],
  status: Status,
) => {
  const changed = rows.filter((row) => row.status !== status);
  const resolved = status === 'resolved';

  if (changed.length === 0) return;

  await tx
    .update(conversations)
    .set({
      status,
      resolvedAt: resolved ? new Date() : null,
      resolvedBy: resolved ? member.userId : null,
      // A resolved conversation keeps nobody waiting; the customer's next message starts again,
      // with the integration's agent answering it when it has one.
      ...(resolved && { ...ANSWERED, operator: agentAnswersNext }),
    })
    .where(
      inArray(
        conversations.id,
        changed.map((row) => row.id),
      ),
    );

  await publishConversationEvents(
    tx,
    member.orgId,
    member.userId,
    changed.map((row) => ({
      conversationId: row.id,
      customerId: row.customerId,
      type: CONVERSATION_EVENTS.statusChanged.type,
      summary: resolved ? 'Resolved the conversation' : `Marked the conversation ${status}`,
      payload: { from: row.status, to: status },
    })),
  );
  await signalConversations(tx, member.orgId, changed);
};

import { ORPCError } from '@orpc/server';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '#/db/client.ts';
import { conversations, messages } from '#/db/inbox.ts';
import { channels, ReplyPolicy } from '#/db/schema.ts';
import { ANSWERED, startWaiting } from './replyClock.ts';
import { statusFrom } from './shared.ts';

/** A message just kept in a conversation, as the conversation shows it. */
type Written = { content: string; createdAt: Date };

/**
 * The text the list shows for conversation `id` once the messages `changed` were rewritten: the
 * newest shown message's when it is one of them, else as it was. The newest is read in the same
 * statement that writes the preview, so a message written meanwhile is never replaced by an older
 * one.
 */
export const previewAfter = (id: string, changed: string[]) => {
  const newest = sql`(select ${messages.id} as id, ${messages.content} as content from ${messages}
    where ${messages.conversationId} = ${id} and ${messages.internal} = false
    order by ${messages.createdAt} desc, ${messages.id} desc limit 1)`;

  return sql`coalesce((select newest.content from ${newest} newest
    where newest.id = any(${sql.param(changed)}::text[])), ${conversations.content})`;
};

/** Whether the conversation's customer already waits on a reply, and its channel's rules. */
const waitingOf = async (tx: Tx, conversationId: string) => {
  const [row] = await tx
    .select({
      waitingSince: conversations.waitingSince,
      firstRespondedAt: conversations.firstRespondedAt,
      replyPolicy: channels.replyPolicy,
    })
    .from(conversations)
    .innerJoin(channels, eq(channels.id, conversations.channelId))
    .where(eq(conversations.id, conversationId));

  if (!row) throw new ORPCError('INTERNAL_SERVER_ERROR');

  return { ...row, replyPolicy: ReplyPolicy.parse(row.replyPolicy) };
};

/**
 * The conversation after its customer's `message`: unread by everyone, reopened, and waiting on a
 * reply unless a member started it. Returns whether the wait began now, and the channel's rules.
 */
export const customerWrote = async (
  tx: Tx,
  conversationId: string,
  message: Written,
  incoming: { outgoing?: boolean; occurredAt?: Date },
) => {
  const waiting = await waitingOf(tx, conversationId);

  // A retried provider file can arrive after a newer message in the same delivery.
  const newer =
    incoming.occurredAt &&
    sql`${conversations.lastMessageAt} > ${incoming.occurredAt.toISOString()}::timestamptz`;

  await tx
    .update(conversations)
    .set({
      content: newer
        ? sql`case when ${newer} then ${conversations.content} else ${message.content} end`
        : message.content,
      messageCount: sql`${conversations.messageCount} + 1`,
      lastMessageAt: newer
        ? sql`greatest(${conversations.lastMessageAt},${message.createdAt.toISOString()}::timestamptz)`
        : message.createdAt,
      customerRespondedLast: !incoming.outgoing,
      readBy: sql`'{}'`,
      status: statusFrom('resolved', 'open'),
      resolvedAt: null,
      resolvedBy: null,
      ...(incoming.outgoing ? ANSWERED : startWaiting(waiting)),
    })
    .where(eq(conversations.id, conversationId));

  return { started: !incoming.outgoing && !waiting.waitingSince, replyPolicy: waiting.replyPolicy };
};

/** The conversation after the team's own reply from outside erxes: answered, its unread state kept. */
export const teamWrote = async (tx: Tx, conversationId: string, message: Written) => {
  await tx
    .update(conversations)
    .set({
      content: message.content,
      messageCount: sql`${conversations.messageCount} + 1`,
      lastMessageAt: message.createdAt,
      customerRespondedLast: false,
      ...ANSWERED,
    })
    .where(eq(conversations.id, conversationId));
};

/**
 * The conversation after a message from the provider's history: counted, and shown as its last
 * only when nothing newer is there. A customer's last message leaves it unread and reopened,
 * since nobody answered it; no reply clock starts for a wait that began before.
 */
export const historyWrote = async (
  tx: Tx,
  conversationId: string,
  message: Written,
  fromTeam: boolean,
) => {
  const [current] = await tx
    .select({ lastMessageAt: conversations.lastMessageAt })
    .from(conversations)
    .where(eq(conversations.id, conversationId));

  const last = !current || current.lastMessageAt <= message.createdAt;

  await tx
    .update(conversations)
    .set({
      messageCount: sql`${conversations.messageCount} + 1`,
      ...(last && {
        content: message.content,
        lastMessageAt: message.createdAt,
        customerRespondedLast: !fromTeam,
        ...(fromTeam
          ? ANSWERED
          : {
              readBy: sql`'{}'`,
              status: statusFrom('resolved', 'open'),
              resolvedAt: null,
              resolvedBy: null,
            }),
      }),
    })
    .where(eq(conversations.id, conversationId));
};

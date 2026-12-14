import { and, asc, count, isNotNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { conversations } from '#/db/inbox.ts';
import { channelMembers, channels } from '#/db/schema.ts';
import { reads } from '#/orpc.ts';
import { membership, seenBy } from '../channels/access.ts';
import { conversationSeenBy, shownIn } from './shownIn.ts';
import { readSql } from './shared.ts';
import { channelKinds } from './kinds.ts';

/**
 * How many open conversations wait unread by the caller: all they see, and each queue of the
 * inbox's sidebar (assigned to them, mentioning them, unassigned, awaiting a reply), the overdue
 * ones read or not, in each channel they belong to, by name, and in each kind of active
 * integration in those channels. A queue's or kind's link filters the inbox by the same rule.
 */
const counts = reads(PERMISSIONS.inboxView)
  .route({
    summary:
      "Count your unread open conversations, in total and per inbox queue, channel and channel's integration kind",
  })
  .input(z.object({ channelId: z.string().min(1).optional() }))
  .output(
    z.object({
      unread: z.number(),
      assignedToMe: z.number(),
      mentioned: z.number(),
      participated: z.number(),
      unassigned: z.number(),
      awaitingResponse: z.number(),
      /** Waiting past the channel's reply target, read or not. */
      overdue: z.number(),
      channels: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          icon: z.string().nullable(),
          /** The caller's personal inbox, which the sidebar shows as My inbox. */
          personal: z.boolean(),
          unread: z.number(),
          /** Active inbox kinds, including the adapter's thread kinds, each with its unread. */
          kinds: z.array(z.object({ kind: z.string(), unread: z.number() })),
        }),
      ),
    }),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    const unread = and(ne(conversations.status, 'resolved'), sql`not ${readSql(member)}`);
    const scope = conversationSeenBy(member, input.channelId);

    const [queues] = await tx
      .select({
        unread: count(),
        assignedToMe: count(
          sql`case when ${conversations.assigneeId} = ${member.userId} then 1 end`,
        ),
        mentioned: count(
          sql`case when ${member.userId} = any(${conversations.mentionedUserIds}) then 1 end`,
        ),
        participated: count(
          sql`case when ${member.userId} = any(${conversations.participantIds}) then 1 end`,
        ),
        unassigned: count(sql`case when ${conversations.assigneeId} is null then 1 end`),
        awaitingResponse: count(sql`case when ${conversations.customerRespondedLast} then 1 end`),
      })
      .from(conversations)
      .where(and(scope, unread));

    // An overdue reply stays counted once read: reading it answers nobody.
    const [late] = await tx
      .select({ overdue: count() })
      .from(conversations)
      .where(
        and(
          scope,
          ne(conversations.status, 'resolved'),
          isNotNull(conversations.waitingSince),
          isNotNull(conversations.replyBreachedAt),
        ),
      );

    const rows = await tx
      .select({
        id: channels.id,
        name: channels.name,
        icon: channels.icon,
        personal: sql<boolean>`${channels.ownerId} is not null`,
        unread: count(conversations.id),
      })
      .from(channels)
      .leftJoin(channelMembers, membership(member, channels.id))
      .leftJoin(conversations, and(shownIn(channels.id), unread))
      .where(seenBy(member, channels.id))
      .groupBy(channels.id)
      // The caller's personal inbox first, then the team channels.
      .orderBy(sql`${channels.ownerId} is null`, asc(channels.name));

    // The same conversations the channel's inbox lists, so a kind's count matches its filtered list.
    const kinds = await channelKinds(tx, member, unread);

    return {
      unread: queues?.unread ?? 0,
      assignedToMe: queues?.assignedToMe ?? 0,
      mentioned: queues?.mentioned ?? 0,
      participated: queues?.participated ?? 0,
      unassigned: queues?.unassigned ?? 0,
      awaitingResponse: queues?.awaitingResponse ?? 0,
      overdue: late?.overdue ?? 0,
      channels: rows.map((channel) => ({
        ...channel,
        kinds: kinds
          .filter((row) => row.channelId === channel.id)
          .map((row) => ({ kind: row.kind, unread: row.unread })),
      })),
    };
  });

export const countProcedures = { counts };

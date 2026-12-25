import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { conversations, integrations } from '#/db/inbox.ts';
import { channelMembers, channels } from '#/db/schema.ts';
import { reads } from '#/orpc.ts';
import { membership, seenBy } from '../channels/access.ts';
import { countWhere } from '../reports/shared.ts';
import { waiting, overdueReply } from './replyClock.ts';
import { INBOX_SCOPE, visibleIntegrations } from './shownIn.ts';
import { readSql } from './shared.ts';
import { conversationKind, kindsOf } from './kinds.ts';

/**
 * Unread by queue, channel and kind, in the channels the caller belongs to. Waiting and overdue
 * count read conversations too.
 */
const counts = reads(PERMISSIONS.inboxView)
  .route({
    summary:
      'Count unread open conversations by queue, channel and kind, plus waiting and overdue conversations even after reading',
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
    const visible = visibleIntegrations(member, INBOX_SCOPE);
    const unread = sql`not ${readSql(member)}`;

    const groups = await tx
      .select({
        channelIds: visible.channelIds,
        kind: conversationKind,
        unread: countWhere(unread),
        assignedToMe: countWhere(and(unread, eq(conversations.assigneeId, member.userId))),
        mentioned: countWhere(
          and(unread, sql`${member.userId} = any(${conversations.mentionedUserIds})`),
        ),
        participated: countWhere(
          and(unread, sql`${member.userId} = any(${conversations.participantIds})`),
        ),
        unassigned: countWhere(and(unread, isNull(conversations.assigneeId))),
        awaitingResponse: countWhere(waiting),
        overdue: countWhere(overdueReply),
      })
      .from(conversations)
      .innerJoin(visible, eq(integrations.id, conversations.integrationId))
      .where(ne(conversations.status, 'resolved'))
      .groupBy(sql`1, 2`);

    // Keep empty channels and active kinds, even if they have no unread conversations.
    const rows = await tx
      .select({
        id: channels.id,
        name: channels.name,
        icon: channels.icon,
        personal: sql<boolean>`${channels.ownerId} is not null`,
        active: sql<
          string[] | null
        >`array_agg(distinct ${integrations.kind} order by ${integrations.kind}) filter (where ${integrations.isActive})`,
      })
      .from(channels)
      .leftJoin(channelMembers, membership(member, channels.id))
      .leftJoin(integrations, eq(integrations.channelId, channels.id))
      .where(seenBy(member, channels.id, INBOX_SCOPE))
      .groupBy(channels.id)
      .orderBy(sql`${channels.ownerId} is null`, asc(channels.name));

    const totals = {
      unread: 0,
      assignedToMe: 0,
      mentioned: 0,
      participated: 0,
      unassigned: 0,
      awaitingResponse: 0,
      overdue: 0,
    };

    const byChannel = new Map(
      rows.map(({ active, ...channel }) => [
        channel.id,
        {
          ...channel,
          unread: 0,
          kinds: (active ?? []).flatMap(kindsOf).map((kind) => ({ kind, unread: 0 })),
        },
      ]),
    );

    for (const group of groups) {
      // Only the queue totals follow the selected inbox. All visible channels keep their badges.
      if (!input.channelId || group.channelIds.includes(input.channelId)) {
        totals.unread += group.unread;
        totals.assignedToMe += group.assignedToMe;
        totals.mentioned += group.mentioned;
        totals.participated += group.participated;
        totals.unassigned += group.unassigned;
        totals.awaitingResponse += group.awaitingResponse;
        totals.overdue += group.overdue;
      }

      for (const id of group.channelIds) {
        const channel = byChannel.get(id);

        if (!channel) continue;
        channel.unread += group.unread;
        const kind = channel.kinds.find((row) => row.kind === group.kind);

        if (kind) kind.unread += group.unread;
      }
    }

    return { ...totals, channels: [...byChannel.values()] };
  });

export const countProcedures = { counts };

import { and, asc, eq, exists, sql } from 'drizzle-orm';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { conversations, integrations } from '#/db/inbox.ts';
import { channels, channelMembers } from '#/db/schema.ts';
import { reads } from '#/orpc.ts';
import { INBOX_SCOPE, visibleIntegrations } from '../inbox/shownIn.ts';
import { membership, seenBy } from './access.ts';
import { Channel, memberIds } from './channels.ts';

/**
 * The channels the caller belongs to, whatever their role, and their personal inbox. Resolving a
 * link, it names the channels of a conversation they may open, which for one who manages every
 * channel can be a channel they are not in.
 */
export const inboxes = reads(PERMISSIONS.inboxView)
  .route({
    summary: 'List the inboxes you can open, personal first, optionally for one conversation',
  })
  .input(z.object({ conversationId: z.string().min(1).optional() }))
  .output(
    z.array(
      Channel.pick({ id: true, name: true, icon: true, memberIds: true }).extend({
        personal: z.boolean(),
        kinds: z.array(z.string()),
      }),
    ),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    const visible = visibleIntegrations(member);

    return tx
      .select({
        id: channels.id,
        name: channels.name,
        icon: channels.icon,
        personal: sql<boolean>`${channels.ownerId} is not null`,
        memberIds: member.can(PERMISSIONS.channelView) ? memberIds : sql<string[]>`'{}'::text[]`,
        kinds: sql<string[]>`array(
          select distinct ${integrations.kind} from ${integrations}
          where ${integrations.channelId} = ${channels.id} and ${integrations.isActive}
          order by ${integrations.kind}
        )`,
      })
      .from(channels)
      .leftJoin(channelMembers, membership(member, channels.id))
      .where(
        input.conversationId
          ? and(
              seenBy(member, channels.id),
              exists(
                tx
                  .select({ id: conversations.id })
                  .from(conversations)
                  .innerJoin(visible, eq(visible.id, conversations.integrationId))
                  .where(
                    and(
                      eq(conversations.id, input.conversationId),
                      sql`${channels.id} = any(${visible.channelIds})`,
                    ),
                  ),
              ),
            )
          : seenBy(member, channels.id, INBOX_SCOPE),
      )
      .orderBy(sql`${channels.ownerId} is null`, asc(channels.name), asc(channels.id));
  });

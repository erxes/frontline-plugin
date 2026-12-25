import type { PluginMember } from '@erxes/plugin-sdk';
import { and, eq, inArray } from 'drizzle-orm';
import { core } from '#/core.ts';
import type { Tx } from '#/db/client.ts';
import { integrations } from '#/db/inbox.ts';
import { channelMembers, channels } from '#/db/schema.ts';
import { logger } from '#/logger.ts';
import { holdsEveryPermission } from '../channels/access.ts';
import { carries } from './shownIn.ts';

/**
 * The ones of `userIds` who see the conversation, so a mention reaches no one else: the members
 * of every channel it shows in, and Owners and Admins, who see every channel but someone else's
 * personal inbox. When core can't tell roles, only the members stay.
 */
export const mentionable = async (
  tx: Tx,
  member: PluginMember,
  conversation: { channelId: string; integrationId: string },
  userIds: string[],
) => {
  const ids = [...new Set(userIds)];

  if (ids.length === 0) return [];

  const shown = await tx
    .select({ id: channels.id, ownerId: channels.ownerId })
    .from(integrations)
    .innerJoin(channels, eq(channels.id, integrations.channelId))
    .where(carries(integrations, conversation.integrationId));

  const rows = await tx
    .selectDistinct({ userId: channelMembers.userId })
    .from(channelMembers)
    .where(
      and(
        inArray(
          channelMembers.channelId,
          shown.map((channel) => channel.id),
        ),
        inArray(channelMembers.userId, ids),
      ),
    );

  const inIt = rows.map((row) => row.userId);
  const rest = ids.filter((id) => !inIt.includes(id));

  if (rest.length === 0 || shown.every((channel) => channel.ownerId)) return inIt.toSorted();

  const users = await core
    .forOrg(member.orgId)
    .users.list({ ids: rest.join(','), limit: rest.length })
    .catch((error: unknown) => {
      logger.error(
        { err: error, channelId: conversation.channelId, userIds: rest },
        'mentioned roles failed',
      );

      return { data: [] };
    });

  const managers = users.data.filter((user) => holdsEveryPermission(user.role));

  return [...inIt, ...managers.map((user) => user.id)].toSorted();
};

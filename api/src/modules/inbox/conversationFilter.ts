import type { PluginMember } from '@erxes/plugin-sdk';
import type { FilterFields } from '@erxes/plugin-sdk/filter';
import { eq, sql } from 'drizzle-orm';
import { conversations, messages } from '#/db/inbox.ts';
import { conversationKind } from './kinds.ts';
import { overdueReply, waiting } from './replyClock.ts';
import { roomIdsOf } from './rooms.ts';
import { readSql, tagIdsOf } from './shared.ts';
import { visibleIntegrations } from './shownIn.ts';

/**
 * What the inbox's filter bar narrows conversations by (`ui/src/modules/inbox/InboxFilter.tsx`),
 * and a report card's filter. The query joins their integration.
 */
export const conversationFilter = (member: PluginMember): FilterFields => ({
  // Every channel it shows in: a page in several channels shows its conversations in each.
  'subject.channelId': {
    type: 'select',
    array: true,
    expr: sql`${visibleIntegrations(member).channelIds}`,
  },
  'subject.integrationId': { type: 'select', expr: conversations.integrationId },
  'subject.kind': { type: 'select', expr: conversationKind },
  // A Discord channel finds its threads' conversations too.
  'subject.roomId': { type: 'select', array: true, expr: roomIdsOf },
  'subject.customerId': { type: 'select', expr: conversations.customerId },
  'subject.status': { type: 'select', expr: conversations.status },
  'subject.assigneeId': { type: 'member', expr: conversations.assigneeId },
  'subject.participantIds': { type: 'member', array: true, expr: conversations.participantIds },
  'subject.mentionedUserIds': { type: 'member', array: true, expr: conversations.mentionedUserIds },
  'subject.tagIds': { type: 'tags', expr: tagIdsOf },
  'subject.isRead': { type: 'boolean', expr: readSql(member) },
  'subject.customerRespondedLast': { type: 'boolean', expr: waiting },
  // The customer waits past the channel's reply target.
  'subject.replyOverdue': {
    type: 'boolean',
    expr: overdueReply,
  },
  'subject.waitingSince': { type: 'date', expr: conversations.waitingSince },
  // The old inbox's automation states: "Automation responded" is a message from neither the
  // customer nor a member, which only the bot writes; "Handed off to operator" is a person's.
  'subject.botReplied': {
    type: 'boolean',
    expr: sql<boolean>`exists (select 1 from ${messages} where ${messages.conversationId} = ${conversations.id}
      and ${messages.customerId} is null and ${messages.userId} is null and not ${messages.internal})`,
  },
  'subject.handedOff': {
    type: 'boolean',
    expr: eq(conversations.operator, 'person'),
  },
  'subject.createdAt': { type: 'date', expr: conversations.createdAt },
  'subject.lastMessageAt': { type: 'date', expr: conversations.lastMessageAt },
  'subject.resolvedAt': { type: 'date', expr: conversations.resolvedAt },
});

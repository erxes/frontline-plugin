import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { channelPath, useChannelScope } from '~/shared/channelScope.ts';
import { useCan } from '~/shared/permissions.ts';
import { Inbox, InboxSkeleton } from './InboxPage.tsx';
import { useInboxCounts, useOpenConversation } from './queries.ts';

/**
 * Where a member without the main inbox goes from it: the open conversation's channel inbox, else
 * their first channel's. With no channel, the main inbox shows the API's refusal.
 */
const ChannelInboxRedirect = () => {
  const [conversationId] = useOpenConversation();
  const counts = useInboxCounts();

  const opened = useQuery({
    ...orpc.conversations.get.queryOptions({ input: { id: conversationId } }),
    enabled: Boolean(conversationId),
  });

  if (counts.isPending || (conversationId && opened.isPending)) return <InboxSkeleton />;

  const channelId = opened.data?.channelId ?? counts.data?.channels[0]?.id;

  if (!channelId) return <Inbox />;

  const open = opened.data ? `?conversationId=${encodeURIComponent(opened.data.id)}` : '';

  return <Navigate to={`${channelPath(channelId, 'inbox')}${open}`} replace />;
};

/**
 * The inbox of the channel the page is inside, or the main one for a member who may use it. A
 * member without any inbox gets the main one's refusal.
 */
export const InboxRoute = () => {
  const inChannel = useChannelScope() !== null;
  const can = useCan();
  const channelsOnly = can('inboxView') && !can('inboxAll');

  return !inChannel && channelsOnly ? <ChannelInboxRedirect /> : <Inbox />;
};

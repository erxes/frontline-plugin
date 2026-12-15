import { Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { channelPath, useChannelScope } from '~/shared/channelScope.ts';
import { useInboxes } from '~/shared/inboxes.ts';
import { ListError } from '~/shared/List.tsx';
import { useCan } from '~/shared/permissions.ts';
import { Inbox, InboxSkeleton } from './InboxPage.tsx';
import { useLastInbox, useRememberInbox } from './inboxLocation.ts';
import { useOpenConversation } from './queries.ts';

/** Explicit conversation links win over the last team, including pages shared by several teams. */
const ChannelInboxRedirect = () => {
  const [conversationId] = useOpenConversation();
  const { search } = useLocation();
  const { data, isPending, error } = useInboxes(conversationId);
  const last = useLastInbox(data);
  const { t } = useTranslation('frontline');

  if (isPending) return <InboxSkeleton />;

  if (error && !data) return <ListError error={error} />;

  const id = last?.id ?? data?.[0]?.id;

  if (!id)
    return conversationId ? (
      <ListError error={new Error(t('no-such-conversation', 'No such conversation'))} />
    ) : (
      <Inbox />
    );

  return <Navigate to={search || !last ? channelPath(id, 'inbox') + search : last.to} replace />;
};

const SelectedInbox = ({ id }: { id: string }) => {
  useRememberInbox(id);

  return <Inbox />;
};

export const InboxRoute = () => {
  const channelId = useChannelScope();
  const can = useCan();

  if (!can('inboxView')) return <Inbox />;

  if (!channelId && !can('inboxAll')) return <ChannelInboxRedirect />;

  return <SelectedInbox id={channelId ?? ''} />;
};

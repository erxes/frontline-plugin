import { memberQueries } from '@erxes/core-contract/client';
import { IconInbox, IconMail } from '@tabler/icons-react';
import { usePrefetchInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  Button,
  cn,
  ListFilter,
  PageContainer,
  RecordList,
  Resizable,
  Skeleton,
  stored,
  useOpenRecord,
  usePageHotkey,
  ViewBar,
} from 'erxes-ui';
import { useAtom } from 'jotai';
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useHasSoftphone } from '@/calls/queries.ts';
import { useChannelScope } from '~/shared/channelScope.ts';
import { channelsQuery } from '~/shared/reference.ts';
import { CONVERSATION_TYPE, INTEGRATION_TYPE, PLUGIN } from '~/plugin.ts';
import { AppHeader } from '~/shared/Header.tsx';
import { AvailabilityToggle } from './Availability.tsx';
import { ListEmpty, ListError } from '~/shared/List.tsx';
import { useListParams } from '~/shared/listPath.ts';
import { QueryBoundary } from '~/shared/QueryBoundary.tsx';
import { BulkBar } from './BulkBar.tsx';
import { sendingTo, useMarkRead, useSendMessage } from './changes.ts';
import { Composer } from './Composer.tsx';
import { isCommentThread } from './composerDraft.ts';
import { ConversationHeader, useListShown } from './ConversationHeader.tsx';
import { ConversationList, RowSkeletons, useListKeys } from './ConversationList.tsx';
import { useInboxFields } from './InboxFilter.tsx';
import { MessageThread, ThreadSkeleton } from './MessageThread.tsx';
import {
  type Conversation,
  conversationTags,
  messagesOptions,
  useConversationCount,
  useConversationSignal,
  useSplitInbox,
  useConversations,
  useRewindConversations,
  useIntegrations,
  useOpenConversation,
  useOpenedConversation,
} from './queries.ts';

const LIST = 'frontline-inbox';

/** The pane's shape while a conversation opened from the address loads: header, thread, reply box. */
const PaneSkeleton = () => (
  <div aria-hidden className="flex min-h-0 flex-1 flex-col">
    <div className="flex h-14 items-center gap-2.5 border-b px-3">
      <Skeleton radius="circle" className="size-8" />
      <span className="flex flex-col gap-1.5">
        <Skeleton className="h-3.5 w-36" />
        <Skeleton className="h-3 w-24" />
      </span>
    </div>
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 px-4 py-6">
      <Skeleton className="h-12 w-2/5" />
      <Skeleton className="h-16 w-1/2 self-end" />
      <Skeleton className="h-10 w-1/3" />
    </div>
    <div className="mx-auto w-full max-w-4xl px-4 pb-4">
      <Skeleton radius="lg" className="h-28" />
    </div>
  </div>
);

const onVisibility = (change: () => void) => {
  document.addEventListener('visibilitychange', change);

  return () => document.removeEventListener('visibilitychange', change);
};

/**
 * Reads the open conversation while the member can see it: once it opens, from the list, the
 * keys or a link, and again as each new message arrives in it. In a tab left in the background
 * it stays unread until the member comes back. Each message is read once while the conversation
 * stays open, so a refused read doesn't retry in a loop; closing it and opening it again does.
 */
const useReadWhileOpen = (conversation: Conversation, selected: boolean) => {
  const { mutate } = useMarkRead();
  const visible = useSyncExternalStore(onVisibility, () => document.visibilityState === 'visible');
  const read = useRef('');
  const id = selected && !conversation.isRead ? conversation.id : '';
  const lastAt = conversation.lastMessageAt.getTime();

  useEffect(() => {
    const message = `${id}@${lastAt}`;

    if (!id) read.current = '';

    if (!id || !visible || read.current === message) return;

    read.current = message;
    mutate({ id });
  }, [id, lastAt, visible, mutate]);
};

/**
 * The open conversation: its header, thread and reply box, and its customer beside them. Its
 * messages load beside it, not after it. The thread waits and fails on its own, so a refused
 * thread keeps the header and reply box; picking another conversation keeps this one up until
 * the next one's messages are in. One that can no longer be read, such as after the member
 * leaves its channel, shows the refusal instead.
 */
const OpenConversation = ({ id }: { id: string }) => {
  usePrefetchInfiniteQuery(messagesOptions(id));

  const { data: conversation, error } = useOpenedConversation(id);
  // One send for the composer and the thread, which shows it while it goes.
  const send = useSendMessage();
  // The softphone's button floats in the corner, so the reply box's Send stays clear of it.
  const softphone = useHasSoftphone();

  useConversationSignal(id);
  const [selected, select] = useOpenConversation();
  useReadWhileOpen(conversation, selected === id);

  const activate = () => {
    if (!selected) void select(id);
  };

  if (error) return <ListError error={error} />;

  // Another conversation gets a new thread and composer, with nothing carried over.
  return (
    <div className="flex min-h-0 flex-1" onPointerDownCapture={activate} onFocusCapture={activate}>
      <div className={cn('flex min-w-0 flex-1 flex-col', softphone && 'pb-10')}>
        <ConversationHeader conversation={conversation} />
        <QueryBoundary fallback={<ThreadSkeleton />}>
          <MessageThread
            key={id}
            conversation={conversation}
            send={send}
            sending={sendingTo(send, id)}
          />
        </QueryBoundary>
        {!isCommentThread(conversation) && (
          <Composer key={id} conversation={conversation} send={send} />
        )}
      </div>
    </div>
  );
};

/** The open conversation on the right; Escape closes it and the list takes the width again. */
const ConversationPane = ({ id }: { id: string }) => {
  return (
    <QueryBoundary fallback={<PaneSkeleton />}>
      <OpenConversation id={id} />
    </QueryBoundary>
  );
};

/** No conversation yet, or none the filters match; a channel admin can add a messenger. */
const InboxEmpty = ({ onConnect }: { onConnect?: () => void }) => {
  const { t } = useTranslation('frontline');

  return (
    <ListEmpty
      icon={<IconInbox />}
      title={t('no-conversations-yet', 'No conversations yet')}
      description={t(
        'no-conversations-description',
        'Conversations from your channels’ messengers and integrations land here.',
      )}
      action={
        onConnect && <Button onClick={onConnect}>{t('add-messenger', 'Add messenger')}</Button>
      }
    />
  );
};

/** The narrowest the list goes: a row still shows a few words of the name, preview and channel, and the time. */
const LIST_MIN = 300;

/** The list's width in pixels, as the member last dragged it. */
const listWidth = stored({
  key: `${PLUGIN}:inbox-list-width`,
  schema: z.number().min(LIST_MIN),
  initial: 360,
});

/**
 * The list on the left and the open conversation on the right, with a handle between them that
 * drags the list wider or narrower; the width stays for the next visit. Pixels, not a share of
 * the page, so the list keeps its width when the window grows.
 */
const InboxColumns = ({
  list,
  pane,
  showList,
}: {
  list: ReactNode;
  pane: ReactNode;
  showList: boolean;
}) => {
  const { t } = useTranslation('frontline');
  const [width, setWidth] = useAtom(listWidth);
  const dragged = useRef(width);
  const wide = useSplitInbox();

  // With nothing open, or no room for both, the list takes the whole width, as the old inbox did.
  if (showList && (!wide || !pane))
    return <aside className="flex min-h-0 flex-1 flex-col">{list}</aside>;

  return (
    <div className="flex min-h-0 flex-1">
      <Resizable.PanelGroup
        onLayoutChanged={(_, { isUserInteraction }) => {
          if (isUserInteraction) setWidth(dragged.current);
        }}
      >
        {showList && (
          <>
            <Resizable.Panel
              id="list"
              defaultSize={width}
              minSize={LIST_MIN}
              maxSize="45%"
              onResize={({ inPixels }) => {
                dragged.current = Math.round(inPixels);
              }}
            >
              <aside className="flex h-full flex-col">{list}</aside>
            </Resizable.Panel>
            <Resizable.Handle aria-label={t('resize-list', 'Resize the conversation list')} />
          </>
        )}
        <Resizable.Panel id="conversation" minSize={showList ? 360 : 0}>
          <section
            aria-label={t('conversation', 'Conversation')}
            className="flex h-full min-w-0 flex-col"
          >
            {pane}
          </section>
        </Resizable.Panel>
      </Resizable.PanelGroup>
    </div>
  );
};

/** The list's and pane's shape while the first page of conversations loads. */
export const InboxSkeleton = () => {
  const [openId] = useOpenConversation();

  return (
    <InboxColumns
      showList={!openId}
      list={<RowSkeletons />}
      pane={openId ? <PaneSkeleton /> : null}
    />
  );
};

/**
 * The conversations on the left and the open one on the right, or the empty inbox. It suspends
 * until the first page is in, and a new filter keeps the old rows up until the new ones are.
 */
const InboxBody = ({ onConnect }: { onConnect?: () => void }) => {
  const [selected, select] = useOpenConversation();
  // The header's toggle hides the list beside an open conversation only.
  const [shown] = useListShown();
  const list = useConversations();
  const rewind = useRewindConversations();
  const { rows: conversations } = list;
  // Pin the first row on channel entry. A live reorder must never change the reply recipient.
  const channel = useChannelScope();
  const params = useListParams();

  const [preview, setPreview] = useState(() =>
    channel && shown && !selected && !params.search && !params.filter ? conversations[0]?.id : null,
  );

  if (preview && (params.filter || params.search)) setPreview(null);

  const openId = selected || (shown && preview) || '';
  usePageHotkey('escape', () => {
    if (!openId) return;
    setPreview(null);
    void select(null);
  });
  // J and K still move the thread and its context while the panel takes the list's space.
  const navigation = useListKeys(conversations, openId);
  // A conversation the filters no longer match stays open beside the empty list.
  const empty = conversations.length === 0;
  // Another filter is another list, so what was picked in the last one goes.
  const filter = JSON.stringify(params);

  if (empty && !openId) return <InboxEmpty onConnect={onConnect} />;

  return (
    <InboxColumns
      showList={shown || !openId}
      pane={openId ? <ConversationPane id={openId} /> : null}
      list={
        empty ? (
          <InboxEmpty onConnect={onConnect} />
        ) : (
          <RecordList.Provider key={filter} listId={LIST}>
            <ConversationList
              conversations={conversations}
              navigation={navigation}
              customers={list.customers}
              paging={list}
              refresh={() => void list.refetch()}
              rewind={rewind}
            />
            <BulkBar conversations={conversations} />
          </RecordList.Provider>
        )
      }
    />
  );
};

/**
 * The inbox: every conversation of the member's channels, or of the one it is inside, under
 * core's list bar, on the left,
 * filtered by channel, integration, status, assignee, tags and more, and the open one on the
 * right with its thread and reply box. An empty inbox with no messenger yet offers a channel admin
 * one; otherwise messengers are added from the channel's settings.
 */
export const Inbox = () => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const channelId = useChannelScope();

  const channels = (useQuery(channelsQuery).data?.channels ?? []).filter(
    (channel) => !channelId || channel.id === channelId,
  );

  const { data: integrations = [], isSuccess: integrationsIn } = useIntegrations();

  // Once the channel, or any channel across the inbox, has a messenger, the empty inbox only waits.
  // Until the integrations are in, it offers none.
  const hasMessenger =
    !integrationsIn ||
    integrations.some(
      (integration) =>
        integration.kind === 'messenger' && (!channelId || integration.channelId === channelId),
    );

  const canConnect = !hasMessenger && channels.some((channel) => channel.canManage);
  // Inside a channel the messenger joins it; across channels the panel asks which.
  const connect = () => openNew(INTEGRATION_TYPE, channelId ? { channelId } : undefined);

  const mails = integrations.some(
    (integration) => integration.kind === 'mail' && integration.isActive,
  );

  return (
    <PageContainer>
      <AppHeader icon={IconInbox} app={{ label: t('inbox', 'Inbox') }}>
        <AvailabilityToggle />
        {mails && (
          <Button variant="outline" onClick={() => openNew(CONVERSATION_TYPE)}>
            <IconMail />
            <span className="sr-only sm:not-sr-only">{t('new-mail', 'New mail')}</span>
          </Button>
        )}
      </AppHeader>
      <ViewBar allLabel={t('all-conversations', 'All conversations')}>
        <ListFilter
          id={LIST}
          fields={useInboxFields()}
          members={memberQueries}
          tags={conversationTags}
          totalCount={useConversationCount()}
        />
      </ViewBar>
      {/* A later page that fails keeps the rows already shown, and its button to try again. */}
      <QueryBoundary fallback={<InboxSkeleton />}>
        <InboxBody key={channelId} onConnect={canConnect ? connect : undefined} />
      </QueryBoundary>
    </PageContainer>
  );
};

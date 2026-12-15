import { IconArrowUp, IconRefresh } from '@tabler/icons-react';
import {
  Button,
  Checkbox,
  type CustomerContact,
  IconTip,
  RecordList,
  ScrollArea,
  Skeleton,
  useCurrentRecord,
  useOpenRecord,
  usePageHotkey,
} from 'erxes-ui';
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  startTransition,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { type CustomContainerComponentProps, Virtualizer, type VirtualizerHandle } from 'virtua';
import { useMinute } from '~/shared/hooks.ts';
import { CONVERSATION_TYPE } from '~/plugin.ts';
import { LoadPage } from '~/shared/List.tsx';
import type { Paging } from '~/shared/paging.ts';
import { usePrefetch } from '~/shared/prefetch.ts';
import { useInboxScroll } from './inboxLocation.ts';
import { ConversationRow, ROW, type RowHandlers } from './ConversationRow.tsx';
import {
  type Conversation,
  prefetchConversation,
  type useConversations,
  useOpenConversation,
  useSplitInbox,
} from './queries.ts';

/**
 * Opens a conversation as a transition: the open one stays in the pane until the next one's
 * messages are in, instead of a skeleton between them.
 */
const useSelectConversation = () => {
  const [openId, setOpenId] = useOpenConversation();
  const wide = useSplitInbox();

  return (conversation: Conversation) =>
    startTransition(
      () => void setOpenId(conversation.id, { history: wide || openId ? 'replace' : 'push' }),
    );
};

/**
 * Above the list: pick every shown conversation, or refresh it. How many match shows in the
 * filter bar, as core's lists have it.
 */
const Toolbar = ({
  children,
  conversations,
  refresh,
}: {
  children: ReactNode;
  conversations: Conversation[];
  refresh: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const selection = RecordList.useSelection();
  const ids = conversations.map((conversation) => conversation.id);
  const all = ids.length > 0 && ids.every((id) => selection.has(id));
  const label = t('refresh', 'Refresh');

  return (
    // Its checkbox sits over the rows' avatars: their wrapper's and their own inset.
    <div className="flex h-10 shrink-0 items-center gap-2 border-b px-4.5">
      <span className="grid size-8 place-items-center">
        <Checkbox
          aria-label={t('select-all-conversations', 'Select all conversations')}
          checked={all}
          indeterminate={!all && ids.some((id) => selection.has(id))}
          onCheckedChange={() => selection.toggleAll(ids)}
        />
      </span>
      <div className="flex flex-1 justify-center">{children}</div>
      <IconTip label={label}>
        <Button variant="ghost" tone="muted" size="icon" aria-label={label} onClick={refresh}>
          <IconRefresh />
        </Button>
      </IconTip>
    </div>
  );
};

/** Placeholders shaped like rows while the first page loads. */
export const RowSkeletons = () => (
  <ul aria-hidden>
    {['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((key) => (
      <li key={key} className="flex gap-3 px-4.5 py-3">
        <Skeleton radius="circle" className="size-8 shrink-0" />
        <span className="flex flex-1 flex-col gap-2 pt-0.5">
          <Skeleton className="h-3.5 w-1/2" />
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3 w-1/3" />
        </span>
      </li>
    ))}
  </ul>
);

/**
 * Moves through the list: J or K anywhere on the page, or the arrow keys inside the list, open
 * the next or previous conversation and keep its row in view and focused.
 */
export const useListKeys = (conversations: Conversation[], openId: string) => {
  const rows = useRef<VirtualizerHandle>(null);
  const select = useSelectConversation();
  const record = useCurrentRecord();
  const { open } = useOpenRecord();

  const move = (step: 1 | -1) => {
    const index = conversations.findIndex((conversation) => conversation.id === openId);
    const nextIndex = index === -1 ? 0 : index + step;
    const next = conversations[nextIndex];

    if (!next || (record && record.contentType !== CONVERSATION_TYPE)) return;

    select(next);

    if (record) open({ contentType: CONVERSATION_TYPE, contentId: next.id });

    if (!rows.current) return;
    rows.current.scrollToIndex(nextIndex);
    // The row renders once the window has scrolled to it.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[${ROW}="${CSS.escape(next.id)}"]`)?.focus(),
    );
  };

  usePageHotkey('j', () => move(1));
  usePageHotkey('k', () => move(-1));

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;

    event.preventDefault();
    move(event.key === 'ArrowDown' ? 1 : -1);
  };

  return { rows, onKeyDown, openId };
};

/** How far down the list scrolls before it offers the way back up. */
const FAR = 600;

/**
 * Back to the newest conversations, once the list is scrolled far or its newest pages dropped
 * off: it scrolls to the top, and when those pages are gone loads the first page again at once
 * instead of paging back up through each.
 */
const BackToTop = ({
  rows,
  paging,
  rewind,
  forget,
}: {
  rows: RefObject<VirtualizerHandle | null>;
  paging: Paging;
  rewind: () => unknown;
  forget: () => void;
}) => {
  const { t } = useTranslation('frontline');

  const label = t('back-to-top', 'Back to top');

  return (
    <Button
      size="sm"
      onClick={() => {
        forget();
        rows.current?.scrollTo(0);

        if (paging.hasPreviousPage) void rewind();
      }}
    >
      <IconArrowUp />
      {label}
    </Button>
  );
};

/** The list the window renders the rows into, named for screen readers. */
const RowList = ({ style, children, ref }: CustomContainerComponentProps) => {
  const { t } = useTranslation('frontline');

  return (
    // As wide as the inbox's column, however it is dragged: erxes-ui's ScrollArea lets its
    // content grow to the widest row, which would push the time and the ends of the previews out
    // of sight, so the rows' text takes no part in measuring it.
    <ul
      ref={ref}
      style={style}
      aria-label={t('conversations', 'Conversations')}
      className="@container w-full"
    >
      {children}
    </ul>
  );
};

/**
 * The conversations on the left of the inbox under their toolbar, the open one marked; the older
 * ones load as the list scrolls near its end, or from the button under it, and Back to top returns
 * to the newest. Only the rows in view and a few around them render, and they read what is
 * open and picked from here, once, instead of each subscribing for itself.
 */
export const ConversationList = ({
  conversations,
  navigation,
  customers,
  paging,
  refresh,
  rewind,
}: {
  conversations: Conversation[];
  navigation: ReturnType<typeof useListKeys>;
  customers: ReadonlyMap<string, CustomerContact>;
  paging: ReturnType<typeof useConversations>;
  refresh: () => void;
  rewind: () => unknown;
}) => {
  const viewport = useRef<HTMLDivElement>(null);
  const { rows, onKeyDown, openId } = navigation;

  const [far, setFar] = useState(false);
  const { remember, restoring, forget } = useInboxScroll(rows, paging);

  const deadlines = conversations.flatMap(({ replyDueAt, waitingSince, status }) =>
    replyDueAt && waitingSince && status !== 'resolved' ? [replyDueAt.getTime()] : [],
  );

  const selection = RecordList.useSelection();

  const handlers: RowHandlers = {
    openId,
    now: useMinute(deadlines),
    selection,
    picking: conversations.some(({ id }) => selection.has(id)),
    select: useSelectConversation(),
    prefetch: usePrefetch(prefetchConversation),
    onKeyDown,
  };

  return (
    <div className="flex h-full flex-col">
      <Toolbar conversations={conversations} refresh={refresh}>
        {(far || paging.hasPreviousPage) && (
          <BackToTop rows={rows} paging={paging} rewind={rewind} forget={forget} />
        )}
      </Toolbar>
      <ScrollArea.Root className="relative min-h-0 flex-1">
        {/* The browser would anchor to the loader below the virtual rows as each page arrives. */}
        <ScrollArea.Viewport ref={viewport} className="overflow-anchor-none">
          {!restoring && <LoadPage paging={paging} newer />}
          <div aria-hidden className="h-1" />
          <Virtualizer
            ref={rows}
            scrollRef={viewport}
            data={conversations}
            as={RowList}
            item="li"
            onScroll={(top) => {
              setFar(top > FAR);
              remember(top);
            }}
          >
            {(conversation) => (
              <ConversationRow
                key={conversation.id}
                conversation={conversation}
                customer={customers.get(conversation.customerId)}
                handlers={handlers}
              />
            )}
          </Virtualizer>
          <LoadPage paging={paging} />
        </ScrollArea.Viewport>
        <ScrollArea.Bar />
      </ScrollArea.Root>
    </div>
  );
};

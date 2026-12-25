import { toast } from 'erxes-ui';
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { VirtualizerHandle } from 'virtua';
import type { Sending } from './changes.ts';
import { type useMessages, type Message, threadOf } from './queries.ts';

/**
 * Whether the messages last changed by gaining earlier ones above those shown, the one change
 * after which the window keeps its place from the end rather than the start.
 */
export const usePrepended = (messages: Message[]) => {
  const ends = { first: messages[0]?.id, last: messages.at(-1)?.id };
  const [seen, setSeen] = useState({ ...ends, prepended: false });

  if (seen.first !== ends.first || seen.last !== ends.last) {
    setSeen({
      ...ends,
      prepended:
        seen.last === ends.last && messages.findIndex((message) => message.id === seen.first) > 0,
    });
  }

  return seen.prepended;
};

/** How near the end the reader has to be for a new message to scroll the thread to it. */
const FOLLOW_PX = 120;

/** How near the top the reader has to scroll for the earlier messages to load. */
const EARLIER_PX = 400;

/** How long virtua keeps scrolling back to its target, 150 ms, with room for a late timer. */
const HOLD_MS = 200;

/** Calls back whenever the element changes size. */
const useResize = (element: RefObject<HTMLElement | null>, onResize: () => void) => {
  const resized = useEffectEvent(onResize);

  useEffect(() => {
    const { current } = element;

    if (!current) return;

    const observer = new ResizeObserver(() => resized());

    observer.observe(current);

    return () => observer.disconnect();
  }, [element]);
};

/**
 * Where the reader is in the thread. A new message scrolls into view while they sit at the end,
 * or when the member sent it, and they stay at the end as the thread resizes; a reader up in the
 * history stays put, and `unseen` counts what came below. Earlier messages load as the reader
 * nears the top, `jumpedTo`, a message's index, scrolls to it, and a message the member sends
 * shows at once at the end.
 */
export const useReader = (
  thread: ReturnType<typeof useMessages>,
  jumpedTo: number,
  sending: Sending | undefined,
) => {
  const { messages } = thread;
  const rows = useRef<VirtualizerHandle>(null);
  const viewport = useRef<HTMLDivElement>(null);
  // While the newest messages are dropped for older ones, the last shown is no new arrival.
  const last = thread.hasPreviousPage ? undefined : messages.at(-1);
  const lastId = last?.id;
  // The member's own message, from the composer, always scrolls into view.
  const sentByMe = Boolean(last && !last.customerId && last.canEdit);
  const [atEnd, setAtEnd] = useState(true);
  const following = useRef(true);
  /** The thread's height at the last scroll. */
  const height = useRef(0);
  /**
   * What virtua's last scroll call holds in place, the end of the thread or the row the reader
   * scrolled to, and when it last scrolled there or saw a row resize: it scrolls there again on
   * every row it measures, until HOLD_MS pass with neither.
   */
  const hold = useRef<{ on: 'end' | 'reader'; at: number }>(undefined);

  const held = () => {
    const { current } = hold;

    return current && performance.now() - current.at < HOLD_MS ? current.on : undefined;
  };

  // The newest message the reader has had in view; what came after it counts as new.
  const [seenId, setSeenId] = useState(lastId);

  if (atEnd && seenId !== lastId) setSeenId(lastId);

  const seenAt = messages.findIndex((message) => message.id === seenId);
  const unseen = atEnd || seenAt === -1 ? 0 : messages.length - 1 - seenAt;

  // virtua clamps the index to the last message.
  const toEnd = () => {
    hold.current = { on: 'end', at: performance.now() };
    rows.current?.scrollToIndex(Infinity, { align: 'end' });
  };

  useEffect(() => {
    if (!lastId || !(following.current || sentByMe)) return;

    hold.current = { on: 'end', at: performance.now() };
    rows.current?.scrollToIndex(Infinity, { align: 'end' });
  }, [lastId, sentByMe]);

  // The thread gets shorter as the composer grows or an agent's request comes in below it.
  useResize(viewport, () => {
    if (following.current) toEnd();
  });

  // A message jumped to centres once its page rendered, and the smooth scroll holds no row.
  useEffect(() => {
    if (jumpedTo === -1) return;

    hold.current = undefined;
    rows.current?.scrollToIndex(jumpedTo, { align: 'center', smooth: true });
  }, [jumpedTo]);

  useEffect(() => {
    if (sending) viewport.current?.scrollTo({ top: viewport.current.scrollHeight });
  }, [sending]);

  const onScroll = (offset: number) => {
    const handle = rows.current;

    if (!handle) return;

    const resized = height.current !== handle.viewportSize;

    height.current = handle.viewportSize;

    // The end moved under a reader who sat at it, or virtua hasn't measured the thread yet: they
    // didn't scroll away.
    if (following.current && (resized || handle.viewportSize === 0)) return toEnd();

    const end = handle.scrollSize - offset - handle.viewportSize < FOLLOW_PX;

    // A reader who scrolls while virtua holds the end moves its hold to the row they reached, so
    // it no longer pulls them back; the virtualizer starts at the scroller's top, so offsets agree.
    const on = held();

    if (on && !end) {
      const row = handle.findItemIndex(offset);

      hold.current = { on: 'reader', at: performance.now() };
      handle.scrollToIndex(row, { offset: offset - handle.getItemOffset(row) });
    } else if (on === 'reader') toEnd();

    following.current = end;
    setAtEnd(end);

    if (offset < EARLIER_PX && thread.hasNextPage && !thread.isFetchingNextPage)
      void thread.fetchNextPage();
  };

  return {
    rows,
    viewport,
    onScroll,
    // A row's resize keeps virtua's hold going, though nothing scrolls.
    onResize: () => {
      if (hold.current) hold.current.at = performance.now();
    },
    atEnd,
    unseen,
    toEnd,
  };
};

/** How long a message the member jumped to stays marked, the smooth scroll to it included. */
const MARK_MS = 1500;

/**
 * Goes to a message, from the pinned bar: loads earlier pages until it is among them, or newer ones
 * when the reader went back so far that the newest were dropped, then centres it and marks it for
 * a moment. One no longer in the thread says so.
 */
export const useJump = (thread: ReturnType<typeof useMessages>) => {
  const { t } = useTranslation('frontline');
  const [marked, setMarked] = useState<string>();
  // The page that holds it renders before the thread can scroll there.
  const index = marked ? thread.messages.findIndex((message) => message.id === marked) : -1;

  useEffect(() => {
    if (index === -1) return;

    const unmark = setTimeout(() => setMarked(undefined), MARK_MS);

    return () => clearTimeout(unmark);
  }, [index]);

  const gone = () => toast({ title: t('message-gone', 'That message is no longer in the thread') });

  const jump = async (target: Pick<Message, 'id' | 'createdAt'>) => {
    let state: Partial<Pick<typeof thread, 'data'>> &
      Pick<typeof thread, 'hasNextPage' | 'hasPreviousPage'> = thread;

    for (;;) {
      const messages = threadOf(state.data);

      if (messages.some((message) => message.id === target.id)) return setMarked(target.id);

      const earlier = messages[0] !== undefined && target.createdAt < messages[0].createdAt;

      const next = earlier
        ? state.hasNextPage && (await thread.fetchNextPage())
        : state.hasPreviousPage && (await thread.fetchPreviousPage());

      if (!next || next.isError) return gone();

      state = next;
    }
  };

  return { marked, markedAt: index, jump, gone };
};

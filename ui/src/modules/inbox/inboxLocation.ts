import { storedFamily } from 'erxes-ui';
import { useAtom, useSetAtom } from 'jotai';
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { VirtualizerHandle } from 'virtua';
import { z } from 'zod';
import { PLUGIN } from '~/plugin.ts';
import { useChannelScope } from '~/shared/channelScope.ts';
import { type InboxChannel, useInboxAccess } from '~/shared/inboxes.ts';
import { useListParams } from '~/shared/listPath.ts';
import type { useConversations } from './queries.ts';

const lastChannel = storedFamily({
  key: `${PLUGIN}:last-channel`,
  schema: z.string(),
  initial: '',
});

const positions = storedFamily({
  key: `${PLUGIN}:inbox-position`,
  schema: z.object({
    id: z.string().optional(),
    index: z.int().nonnegative(),
    offset: z.number(),
    page: z.int().nonnegative(),
  }),
  initial: { id: undefined, index: 0, offset: 0, page: 0 },
  session: true,
});

/**
 * Remembers the channel whose inbox is open, so the Inbox link returns to it. Only the channel: its
 * whole inbox opens again, never a filter left on from last time.
 */
export const useRememberInbox = (channelId: string) => {
  const setLast = useSetAtom(lastChannel(useInboxAccess()));

  useEffect(() => {
    if (channelId) setLast(channelId);
  }, [channelId, setLast]);
};

/** The last channel the member opened, while the server still lists it for them. */
export const useLastInbox = (channels: InboxChannel[] = []) => {
  const [last] = useAtom(lastChannel(useInboxAccess()));

  return channels.find(({ id }) => id === last)?.id;
};

/** Anchor at the first visible row. Before measurement the list can be shorter than its saved scrollTop. */
export const useInboxScroll = (
  rows: RefObject<VirtualizerHandle | null>,
  paging: ReturnType<typeof useConversations>,
) => {
  const key = JSON.stringify([useInboxAccess(), useChannelScope(), useListParams()]);
  const [saved, save] = useAtom(positions(key));
  const { id, index, offset, page: savedPage } = saved;
  const anchor = useRef(saved);
  // The cursor chain still counts pages that fell out of the ten-page window.
  const page = paging.data.pageParams.at(-1)?.before.length ?? 0;
  const [through, setThrough] = useState(savedPage);
  const restoring = page < through && paging.hasNextPage && !paging.isFetchNextPageError;

  if (through && !restoring) setThrough(0);

  useLayoutEffect(() => {
    // Storage validates into a fresh object on mount. Only changed values should run cleanup.
    anchor.current = { id, index, offset, page: savedPage };
    const remember = () => save(anchor.current);
    window.addEventListener('pagehide', remember);

    return () => {
      window.removeEventListener('pagehide', remember);
      remember();
    };
  }, [id, index, offset, savedPage, save]);

  useLayoutEffect(() => {
    if (restoring) {
      if (!paging.isFetching) void paging.fetchNextPage();

      return;
    }

    const list = rows.current;
    const first = anchor.current;

    if (!list || !(first.index || first.offset)) return;

    // A live arrival can move a row even when the page still holds the same number of rows.
    const next = paging.rows.findIndex((row) => row.id === first.id);
    const target = next < 0 ? first.index : next;

    if (target !== first.index || !list.scrollOffset)
      list.scrollToIndex(target, { offset: first.offset });
  }, [rows, paging, restoring]);

  const remember = (top: number) => {
    const list = rows.current;

    if (!list || restoring) return;

    const first = list.findItemIndex(top);

    anchor.current = {
      id: paging.rows[first]?.id,
      index: first,
      offset: top - list.getItemOffset(first),
      page: top ? page : 0,
    };
  };

  /** Back to the newest rows. A restore still paging toward the saved row stops, or it would scroll back down. */
  const forget = () => {
    anchor.current = { id: undefined, index: 0, offset: 0, page: 0 };
    setThrough(0);
  };

  return { remember, restoring, forget };
};

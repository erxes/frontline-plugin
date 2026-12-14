import { listFilterQuery, storedFamily } from 'erxes-ui';
import { useAtom } from 'jotai';
import { createLoader, createSerializer, parseAsString, useQueryStates } from 'nuqs';
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import type { VirtualizerHandle } from 'virtua';
import { z } from 'zod';
import { PLUGIN } from '~/plugin.ts';
import { channelPath, useChannelScope } from '~/shared/channelScope.ts';
import { type InboxChannel, useInboxAccess } from '~/shared/inboxes.ts';
import { useListParams } from '~/shared/listPath.ts';
import type { useConversations } from './queries.ts';

const lastChannel = storedFamily({
  key: `${PLUGIN}:last-channel`,
  schema: z.string(),
  initial: '',
});

const searches = storedFamily({
  key: `${PLUGIN}:inbox-search`,
  schema: z.string(),
  initial: '',
  session: true,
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

const params = { ...listFilterQuery, conversationId: parseAsString };
const serialize = createSerializer(params);
const parse = createLoader(params);

/** Keep the filter and thread in this tab, without carrying an unrelated record panel across teams. */
export const useRememberInbox = (channelId: string) => {
  const access = useInboxAccess();
  const [, setLast] = useAtom(lastChannel(access));
  const [, setSearch] = useAtom(searches(`${access}:${channelId}`));
  const [values] = useQueryStates(params);
  const search = serialize(values);

  useLayoutEffect(() => {
    // The next team's query can reach the outgoing inbox before it unmounts.
    const path = channelPath(channelId, 'inbox');

    if (!channelId || location.pathname !== path) return;
    setLast(channelId);
    setSearch(search);

    // A reload can follow a queue link before its new list finishes rendering.
    const remember = () => {
      if (location.pathname === path) setSearch(serialize(parse(new URL(location.href))));
    };

    window.addEventListener('pagehide', remember);

    return () => window.removeEventListener('pagehide', remember);
  }, [channelId, search, setLast, setSearch]);
};

export const useInboxDestination = (channelId: string) => {
  const [search] = useAtom(searches(`${useInboxAccess()}:${channelId}`));

  return channelPath(channelId, 'inbox') + search;
};

/** Only a channel still in the server's reply can take the member back to their last view. */
export const useLastInbox = (channels: InboxChannel[] = []) => {
  const [last] = useAtom(lastChannel(useInboxAccess()));
  const channel = channels.find(({ id }) => id === last);
  const to = useInboxDestination(channel?.id ?? '');

  return channel && { id: channel.id, to };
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

  return { remember, restoring };
};

import { listFilterQuery, storedFamily } from 'erxes-ui';
import { useAtom } from 'jotai';
import { createLoader, createSerializer, parseAsString, useQueryStates } from 'nuqs';
import { type RefObject, useLayoutEffect, useRef } from 'react';
import type { VirtualizerHandle } from 'virtua';
import { z } from 'zod';
import { PLUGIN } from '~/plugin.ts';
import { channelPath, useChannelScope } from '~/shared/channelScope.ts';
import { type InboxChannel, useInboxAccess } from '~/shared/inboxes.ts';
import { useListParams } from '~/shared/listPath.ts';
import type { Conversation } from './queries.ts';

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
  schema: z.object({ id: z.string().optional(), index: z.int().nonnegative(), offset: z.number() }),
  initial: { id: undefined, index: 0, offset: 0 },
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
    setLast(channelId);

    if (!channelId) return;
    setSearch(search);

    // A reload can follow a queue link before its new list finishes rendering.
    const remember = () => {
      if (location.pathname === channelPath(channelId, 'inbox'))
        setSearch(serialize(parse(new URL(location.href))));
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
  conversations: Conversation[],
) => {
  const key = JSON.stringify([useInboxAccess(), useChannelScope(), useListParams()]);
  const [{ id, index, offset }, save] = useAtom(positions(key));
  const anchor = useRef({ id, index, offset });

  useLayoutEffect(() => {
    anchor.current = { id, index, offset };

    return () => save(anchor.current);
  }, [id, index, offset, save]);

  useLayoutEffect(() => {
    const list = rows.current;
    const first = anchor.current;

    if (!list || !(first.index || first.offset)) return;

    // A live arrival can move a row even when the page still holds the same number of rows.
    const next = conversations.findIndex((row) => row.id === first.id);
    const target = next < 0 ? first.index : next;

    if (target !== first.index || !list.scrollOffset)
      list.scrollToIndex(target, { offset: first.offset });
  }, [rows, conversations]);

  return (top: number) => {
    const list = rows.current;

    if (!list) return;

    const first = list.findItemIndex(top);

    anchor.current = {
      id: conversations[first]?.id,
      index: first,
      offset: top - list.getItemOffset(first),
    };
  };
};

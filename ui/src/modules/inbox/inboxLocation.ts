import { listFilterQuery, storedFamily } from 'erxes-ui';
import { useAtom } from 'jotai';
import { createSerializer, parseAsString, useQueryStates } from 'nuqs';
import { type RefObject, useEffect, useLayoutEffect } from 'react';
import { z } from 'zod';
import { PLUGIN } from '~/plugin.ts';
import { channelPath, useChannelScope } from '~/shared/channelScope.ts';
import { type InboxChannel, useInboxAccess } from '~/shared/inboxes.ts';
import { useListParams } from '~/shared/listPath.ts';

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
  schema: z.number(),
  initial: 0,
  session: true,
});

const params = { ...listFilterQuery, conversationId: parseAsString };
const serialize = createSerializer(params);

/** Keep the filter and thread in this tab, without carrying an unrelated record panel across teams. */
export const useRememberInbox = (channelId: string) => {
  const access = useInboxAccess();
  const [, setLast] = useAtom(lastChannel(access));
  const [, setSearch] = useAtom(searches(`${access}:${channelId}`));
  const [values] = useQueryStates(params);
  const search = serialize(values);

  useEffect(() => {
    setLast(channelId);

    if (channelId) setSearch(search);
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

/** The list remounts on a team or filter change. Restore it before the browser paints. */
export const useInboxScroll = (viewport: RefObject<HTMLDivElement | null>) => {
  const key = JSON.stringify([useInboxAccess(), useChannelScope(), useListParams()]);
  const [top, setTop] = useAtom(positions(key));

  useLayoutEffect(() => {
    const node = viewport.current;

    if (!node) return;

    node.scrollTo({ top });

    return () => setTop(node.scrollTop);
  }, [viewport, top, setTop]);
};

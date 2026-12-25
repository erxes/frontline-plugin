import { type InferClientOutputs, ORPCError } from '@orpc/client';
import type { Client } from '@frontline/api';
import { useQuery } from '@tanstack/react-query';
import { useHostSession } from 'erxes-ui';
import { orpc } from '~/orpc.ts';
import { useCan } from './permissions.ts';
import { REFERENCE_MS } from './reference.ts';

export type InboxChannel = InferClientOutputs<Client>['channels']['inboxes'][number];

/** Never reuse another member's locations, links or badges on a shared browser. */
export const useInboxAccess = () => {
  const session = useHostSession();
  const can = useCan();

  return JSON.stringify([
    session?.organization.id,
    session?.user.id,
    can('inboxView'),
    can('inboxAll'),
    can('channelView'),
    can('channelManage'),
  ]);
};

/** Permitted destinations come from the server, independently of unread totals. */
export const useInboxes = (conversationId?: string) => {
  const options = orpc.channels.inboxes.queryOptions({
    input: { conversationId: conversationId || undefined },
  });

  const { data, error, isPending, refetch } = useQuery({
    ...options,
    queryKey: [...options.queryKey, useInboxAccess()],
    enabled: useCan()('inboxView'),
    staleTime: conversationId ? 0 : REFERENCE_MS,
    retry: false,
  });

  // Keep this member's links through a temporary outage, but never after a refusal.
  const refused = error instanceof ORPCError && error.status < 500;

  return { data: refused ? undefined : data, error, isPending, refetch };
};

/** A channel scope narrows the queues. Channel and source badges always cover every permitted destination. */
export const useInboxCounts = (channelId?: string | null) => {
  const options = orpc.conversations.counts.queryOptions({
    input: { channelId: channelId ?? undefined },
  });

  const enabled = useCan()('inboxView') && channelId !== null;

  const { data, error } = useQuery({
    ...options,
    queryKey: [...options.queryKey, useInboxAccess()],
    enabled,
    staleTime: 15_000,
    retry: false,
    gcTime: 0,
  });

  const refused = error instanceof ORPCError && error.status < 500;

  return { data: enabled && !refused ? data : undefined };
};

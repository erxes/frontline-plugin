import { useQuery } from '@tanstack/react-query';
import { orpc } from '~/orpc.ts';
import { PLUGIN } from '~/plugin.ts';
import type { Conversation } from './queries.ts';

/**
 * The post a `facebook-post` thread hangs under, read from Meta. Its thread is
 * `comment:<post>:<author>`, so the cache keys on the post and its threads share one read.
 */
export const useFacebookPost = ({
  id,
  integrationId,
  externalId,
}: Pick<Conversation, 'id' | 'integrationId' | 'externalId'>) =>
  useQuery({
    queryKey: [PLUGIN, 'facebook-post', integrationId, externalId?.split(':')[1]],
    queryFn: () => orpc.integrations.meta.posts.get.call({ conversationId: id }),
    staleTime: 60_000,
  });

export type FacebookPost = NonNullable<ReturnType<typeof useFacebookPost>['data']>;

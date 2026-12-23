import { useQuery } from '@tanstack/react-query';
import { Skeleton } from 'erxes-ui';
import { Navigate } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { channelPath } from '~/shared/channelScope.ts';

/** Opens the member's personal inbox, made by the API on the first visit, inside it. */
export const PersonalChannel = () => {
  const channel = useQuery({
    ...orpc.channels.personal.queryOptions(),
    queryFn: async ({ client }) => {
      const personal = await orpc.channels.personal.call();
      // The sidebar may have started loading before this channel existed.
      const inboxes = { queryKey: orpc.channels.inboxes.key() };
      await client.cancelQueries(inboxes);
      void client.invalidateQueries(inboxes);

      return personal;
    },
  });

  if (channel.data) return <Navigate to={channelPath(channel.data.id, 'inbox')} replace />;

  if (channel.error) return <p className="p-6 text-destructive">{channel.error.message}</p>;

  return <Skeleton className="m-6 h-8 w-56" />;
};

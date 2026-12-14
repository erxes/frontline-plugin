import { IconCircles } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import type { TListFilterField } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useChannelScope } from './channelScope.ts';
import { channelsQuery } from './reference.ts';

/**
 * The channel field of a list's filter, on `subject.channelId`. A member in one channel, or a
 * page inside one, gets none: every row is in that channel.
 */
export const useChannelField = (): TListFilterField[] => {
  const { t } = useTranslation('frontline');
  const channels = useQuery(channelsQuery).data?.channels ?? [];

  if (useChannelScope() !== null || channels.length <= 1) return [];

  return [
    {
      path: 'subject.channelId',
      label: t('channel', 'Channel'),
      type: 'select',
      icon: IconCircles,
      options: channels.map((channel) => ({ value: channel.id, label: channel.name })),
    },
  ];
};

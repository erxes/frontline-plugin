import { IconCircles } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { IconComponent, PanelFormRow, Select, RecordLink } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useChannels } from '@/channels/useChannels.ts';
import { CHANNEL_TYPE } from '~/plugin.ts';
import { useCan } from './permissions.ts';
import { channelsQuery } from './reference.ts';

/** A channel by its icon and name, as the inbox's sidebar shows it, or nothing for one not seen. */
export const ChannelLabel = ({ id }: { id: string }) => {
  const channel = useQuery(channelsQuery).data?.channels.find((one) => one.id === id);

  if (!channel) return null;

  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0">
      {channel.icon ? <IconComponent name={channel.icon} /> : <IconCircles />}
      <span className="truncate">{channel.name}</span>
    </span>
  );
};

/** A channel's icon and name as a link to it; `name` as text, or nothing, for one not seen. */
export const ChannelLink = ({ id, name }: { id: string; name?: string }) => {
  const channels = useQuery({ ...channelsQuery, enabled: useCan()('channelView') }).data?.channels;
  const channel = channels?.find((one) => one.id === id);

  if (!channel) return name ? <span className="truncate">{name}</span> : null;

  return (
    <RecordLink
      look="chip"
      record={{ contentType: CHANNEL_TYPE, contentId: id }}
      title={channel.name}
    >
      <ChannelLabel id={id} />
    </RecordLink>
  );
};

/** The channels the member is an admin of, the ones a new record can go in. */
export const useManagedChannels = () =>
  (useChannels().data?.channels ?? []).filter((channel) => channel.canManage);

/**
 * The channel a new record goes to: `picked` while the member is still its admin, else their
 * first. A draft can hold a channel deleted or taken from them since.
 */
export const useNewRecordChannel = (picked: string) => {
  const managed = useManagedChannels();

  return (managed.find((channel) => channel.id === picked) ?? managed[0])?.id ?? '';
};

/**
 * A pick of one channel the member is an admin of. The record's own channel is listed too, so a
 * member who only reads the record sees its name.
 */
export const ChannelSelect = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (channelId: string) => void;
}) => {
  const { t } = useTranslation('frontline');

  const channels = (useChannels().data?.channels ?? []).filter(
    (channel) => channel.canManage || channel.id === value,
  );

  return (
    <Select value={value} onValueChange={(next) => typeof next === 'string' && onChange(next)}>
      <Select.Trigger aria-label={t('channel', 'Channel')}>
        <Select.Value placeholder={t('choose-channel', 'Choose a channel')} />
      </Select.Trigger>
      <Select.Content>
        {channels.map((channel) => (
          <Select.Item key={channel.id} value={channel.id}>
            {channel.name}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
};

/**
 * A draft's channel row: the channels the member is an admin of, the first picked until another
 * is, and `missing` under it when there is none.
 */
export const ChannelRow = ({
  value,
  onChange,
  missing,
}: {
  value: string;
  onChange: (channelId: string) => void;
  missing: string;
}) => {
  const { t } = useTranslation('frontline');
  const first = useManagedChannels()[0]?.id ?? '';

  return (
    <PanelFormRow label={t('channel', 'Channel')} required error={first ? undefined : missing}>
      <ChannelSelect value={value || first} onChange={onChange} />
    </PanelFormRow>
  );
};

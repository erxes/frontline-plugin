import { IconCircles } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { PanelFormRow } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { ChannelLabel, useManagedChannels } from '~/shared/ChannelSelect.tsx';
import { PickerField } from '~/shared/Pickers.tsx';
import { channelsQuery, integrationsQuery } from '~/shared/reference.ts';

/** The channels a connected account takes conversations into already. */
export const useAccountChannels = (accountId: string) =>
  new Set(
    (useQuery(integrationsQuery).data ?? [])
      .filter(({ config }) => config.accountId === accountId)
      .map((integration) => integration.channelId),
  );

/**
 * The channels a connected page, bot or mailbox goes into, several picked from a searchable list
 * of the ones the member is an admin of. The ones it is in already are named under the field and
 * left out of the list: its conversations show in every channel it is in, stored once.
 */
export const ChannelChecks = ({
  accountId,
  value,
  onChange,
}: {
  accountId: string;
  value: string[];
  onChange: (channelIds: string[]) => void;
}) => {
  const { t } = useTranslation('frontline');
  const managed = useManagedChannels();
  const joined = useAccountChannels(accountId);

  const names = new Map(
    (useQuery(channelsQuery).data?.channels ?? []).map((channel) => [channel.id, channel.name]),
  );

  const already = [...joined].flatMap((id) => names.get(id) ?? []);

  return (
    <PanelFormRow
      label={t('channels', 'Channels')}
      icon={IconCircles}
      required
      error={
        managed.length === 0
          ? t('account-channel-first', 'Be an admin of a channel to add this account.')
          : undefined
      }
      hint={
        already.length > 0
          ? t('in-channels-already', 'Already in {{channels}}', { channels: already.join(', ') })
          : undefined
      }
    >
      <PickerField
        label={t('search-channels', 'Search channels')}
        placeholder={t('choose-channels', 'Choose channels')}
        display={
          <span className="flex min-w-0 flex-wrap gap-1 py-0.5">
            {value.map((id) => (
              <span key={id} className="max-w-full rounded-md border px-1.5 py-0.5 text-xs">
                <ChannelLabel id={id} />
              </span>
            ))}
          </span>
        }
        options={managed
          .filter((channel) => !joined.has(channel.id))
          .map((channel) => ({ value: channel.id, label: channel.name }))}
        value={value}
        onValueChange={onChange}
        multiple
      />
    </PanelFormRow>
  );
};

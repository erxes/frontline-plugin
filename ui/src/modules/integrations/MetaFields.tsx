import { IconBrandFacebook, IconFiles } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { PanelFormRow } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PickerField } from '~/shared/Pickers.tsx';
import { integrationsQuery } from '~/shared/reference.ts';
import { useFacebookConnections, useFacebookPages, useMetaAccounts } from './useIntegrations.ts';

/**
 * What each page already is, by its Facebook id: in `channelId` when the form was opened from
 * it, else connected. A page not in the map isn't connected yet.
 */
const usePageStates = (channelId: string | undefined) => {
  const { t } = useTranslation('frontline');
  const accounts = useMetaAccounts().data ?? [];
  const integrations = useQuery(integrationsQuery).data ?? [];

  const inChannel = new Set(
    integrations
      .filter((integration) => channelId && integration.channelId === channelId)
      .map((integration) => integration.config.accountId),
  );

  return new Map(
    accounts
      .filter((account) => account.provider === 'facebook')
      .map((account) => [
        account.externalId,
        inChannel.has(account.id)
          ? t('page-in-this-channel', 'In this channel')
          : t('page-connected', 'Connected'),
      ]),
  );
};

/**
 * The connection's pages to connect, none to start with, so only the pages the member picks
 * connect. Opened from a channel, they join it.
 */
const PageFields = ({ connectionId, channelId }: { connectionId: string; channelId?: string }) => {
  const { t } = useTranslation('frontline');
  const pages = useFacebookPages(connectionId);
  const states = usePageStates(channelId);
  const [picked, setPicked] = useState<string[]>([]);
  const label = t('facebook-pages-label', 'Pages');

  // Pages not connected yet come first, then the connected ones, each marked as what it is.
  const options = (pages.data?.data ?? [])
    .map(({ id, name, instagram }) => ({
      value: id,
      label: instagram ? `${name} · @${instagram}` : name,
      hint: states.get(id),
    }))
    .toSorted((a, b) => Number(a.hint !== undefined) - Number(b.hint !== undefined));

  return (
    <PanelFormRow
      label={label}
      icon={IconFiles}
      required
      hint={
        channelId
          ? t(
              'facebook-pages-hint',
              "The pages that join this channel, each with its Instagram account. Add more later from the channel's Connect menu.",
            )
          : t(
              'facebook-pages-hint-account',
              "The pages to connect, each with its Instagram account. Add each to a channel from its row's menu.",
            )
      }
    >
      <PickerField
        label={label}
        multiple
        display={options
          .filter((option) => picked.includes(option.value))
          .map((option) => option.label)
          .join(', ')}
        placeholder={t('facebook-pages-placeholder', 'Pick pages')}
        options={options}
        value={picked}
        onValueChange={setPicked}
        loading={pages.isPending && connectionId !== ''}
        error={pages.error}
      />
      {picked.map((id) => (
        <input key={id} type="hidden" name="pageIds" value={id} />
      ))}
    </PanelFormRow>
  );
};

/**
 * Facebook and Instagram: one of the organisation's Facebook connections in core, the first to
 * start with, and the pages the member picks, each with its Instagram account. With none, it
 * links to core's Settings › Integrations › Facebook, where an organisation connects one.
 */
export const MetaFields = ({ channelId }: { channelId?: string }) => {
  const { t } = useTranslation('frontline');
  const connections = useFacebookConnections();
  const [picked, setPicked] = useState<string | null>(null);

  const options = (connections.data?.data ?? []).map(({ id, name }) => ({
    value: id,
    label: name,
  }));

  const connectionId = picked ?? options[0]?.value ?? '';
  const label = t('facebook-connection-label', 'Facebook connection');

  const hint = t(
    'facebook-connection-hint',
    "Pages and Instagram accounts connect through erxes's Facebook connection. Pages connected before move to it.",
  );

  if (connections.data && options.length === 0)
    return (
      <PanelFormRow label={label} icon={IconBrandFacebook} hint={hint}>
        <Link to={connections.data.settingsPath} className="text-sm underline">
          {t('facebook-connection-none', 'Connect Facebook in Settings › Integrations › Facebook')}
        </Link>
      </PanelFormRow>
    );

  return (
    <>
      <PanelFormRow
        label={label}
        icon={IconBrandFacebook}
        required
        hint={channelId ? undefined : hint}
      >
        <PickerField
          label={label}
          display={options.find((option) => option.value === connectionId)?.label ?? connectionId}
          placeholder={label}
          options={options}
          value={connectionId ? [connectionId] : []}
          onValueChange={([id]) => id && setPicked(id)}
          loading={connections.isPending}
          error={connections.error}
        />
        <input type="hidden" name="connectionId" value={connectionId} />
      </PanelFormRow>
      <PageFields key={connectionId} connectionId={connectionId} channelId={channelId} />
    </>
  );
};

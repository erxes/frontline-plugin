import { IconBrandFacebook, IconFiles } from '@tabler/icons-react';
import { PanelFormRow } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PickerField } from '~/shared/Pickers.tsx';
import { useFacebookConnections, useFacebookPages } from './useIntegrations.ts';

/**
 * The connection's pages that join the channel the form was opened from, none to start with, so
 * a channel gets only the pages its admin picks.
 */
const PageFields = ({ connectionId }: { connectionId: string }) => {
  const { t } = useTranslation('frontline');
  const pages = useFacebookPages(connectionId);
  const [picked, setPicked] = useState<string[]>([]);
  const label = t('facebook-pages-label', 'Pages');

  const options = (pages.data?.data ?? []).map(({ id, name, instagram }) => ({
    value: id,
    label: instagram ? `${name} · @${instagram}` : name,
  }));

  return (
    <PanelFormRow
      label={label}
      icon={IconFiles}
      required
      hint={t(
        'facebook-pages-hint',
        "The pages that join this channel, each with its Instagram account. Add more later from the channel's Connect menu.",
      )}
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
 * start with. Opened from a channel, the member picks the pages that join it; elsewhere every
 * page the connection manages connects, with its Instagram account. With none, it links to
 * core's Settings › Integrations › Facebook, where an organisation connects one.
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
    "Pages and Instagram accounts connect through erxes's Facebook connection. Every page it manages connects; pages connected before move to it.",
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
      {channelId && <PageFields key={connectionId} connectionId={connectionId} />}
    </>
  );
};

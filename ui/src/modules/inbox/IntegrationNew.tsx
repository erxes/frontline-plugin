import { IconLetterCase, IconMessage } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { PanelFormLayout, type TRecordDraftProps, textOf } from 'erxes-ui';
import { type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { messengerPath } from '@/messenger/queries.ts';
import { orpc } from '~/orpc.ts';
import { ChannelRow, useNewRecordChannel } from '~/shared/ChannelSelect.tsx';
import { TextRow } from '~/shared/TextRow.tsx';
import { ChannelChecks, useAccountChannels } from './ChannelChecks.tsx';
import { type Integration, useIntegrationChange } from './queries.ts';

/** Opens what a draft added: a new messenger on its settings page, else the last account row. */
const useAdded = (onCreated: (id: string) => void) => {
  const { onSuccess } = useIntegrationChange();
  const navigate = useNavigate();

  return (integration: Integration | undefined) => {
    onSuccess();

    if (!integration) return;

    onCreated(integration.id);

    if (integration.kind === 'messenger') void navigate(messengerPath(integration.id));
  };
};

/**
 * A new website messenger in core's side panel: the channel its conversations land in, its name
 * and the welcome its visitors see. Opened with a connected account's `kind` and `accountId`, it
 * adds that page, bot or mailbox to each channel checked instead, and its conversations show in
 * every one. Only the channels the member is an admin of are offered; a `channelId` picks one. A
 * new messenger opens on its settings page, where its look and install code are.
 */
export const IntegrationNew = ({ defaults, onCreated, onCancel }: TRecordDraftProps) => {
  const { t } = useTranslation('frontline');
  // A connected page or account's list opens the draft with its kind and id.
  const kind = textOf(defaults.kind) || 'messenger';
  const accountId = textOf(defaults.accountId);

  // A channel's page opens it with that channel picked.
  const [picked, setChannelId] = useState(() => textOf(defaults.channelId));
  const channelId = useNewRecordChannel(picked);
  const joined = useAccountChannels(accountId);
  const [checked, setChecked] = useState(() => (picked && !joined.has(picked) ? [picked] : []));

  const added = useAdded(onCreated);

  const create = useMutation(
    orpc.integrations.create.mutationOptions({ onSuccess: (integration) => added(integration) }),
  );

  // A connected account goes into every channel checked, all or none.
  const addToChannels = useMutation(
    orpc.integrations.addToChannels.mutationOptions({ onSuccess: (rows) => added(rows.at(-1)) }),
  );

  const toAdd = checked.filter((id) => !joined.has(id));
  const [unpicked, setUnpicked] = useState(false);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = textOf(form.get('name'));

    setUnpicked(Boolean(accountId) && toAdd.length === 0);

    if (accountId && toAdd.length === 0) return;

    if (accountId) addToChannels.mutate({ channelIds: toAdd, kind, name, config: { accountId } });
    else create.mutate({ channelId, kind, name, config: { welcome: textOf(form.get('welcome')) } });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <PanelFormLayout
        onCancel={onCancel}
        saving={create.isPending || addToChannels.isPending}
        saveLabel={
          accountId ? t('add-to-channel', 'Add to a channel') : t('add-messenger', 'Add messenger')
        }
      >
        {accountId ? (
          <ChannelChecks accountId={accountId} value={checked} onChange={setChecked} />
        ) : (
          <ChannelRow
            value={channelId}
            onChange={setChannelId}
            missing={t('messenger-channel-first', 'Be an admin of a channel to add a messenger.')}
          />
        )}
        <TextRow
          label={t('name', 'Name')}
          icon={IconLetterCase}
          name="name"
          required
          placeholder={t('messenger-name-placeholder', 'Website')}
          defaultValue={textOf(defaults.name)}
        />
        {!accountId && (
          <TextRow
            label={t('welcome-message', 'Welcome message')}
            icon={IconMessage}
            name="welcome"
            multiline
          />
        )}
        {unpicked && (
          <p role="alert" className="text-xs text-destructive-text">
            {t('pick-a-channel', 'Check a channel to add it to.')}
          </p>
        )}
        {(create.error ?? addToChannels.error) && (
          <p role="alert" className="text-xs text-destructive-text">
            {(create.error ?? addToChannels.error)?.message}
          </p>
        )}
      </PanelFormLayout>
    </form>
  );
};

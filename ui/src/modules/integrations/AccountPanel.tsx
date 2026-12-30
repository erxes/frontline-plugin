import { WhatsAppDetails } from './WhatsAppDetails.tsx';
import {
  IconBrandFacebook,
  IconCalendarCheck,
  IconCircles,
  IconDots,
  IconKey,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  buttonVariants,
  PanelSection,
  Skeleton,
  Spinner,
  type TRecordSlotProps,
  useFormat,
  useOpenRecord,
  RecordNextStep,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useCanConnect } from './ConnectMenu.tsx';
import { integrationPage } from './keys.ts';
import { Link } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { ACCOUNT_TYPE, INTEGRATION_TYPE } from '~/plugin.ts';
import { InfoRow, PanelError } from '~/shared/Panel.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import { StatusBadge } from './parts.tsx';
import { DiscordInvite, PhoneSettings, TelegramWebhook } from './AccountSettings.tsx';
import { MetaPermissions } from './MetaPermissions.tsx';
import {
  type Account,
  isMeta,
  useAccount,
  useCanAddToChannel,
  useRepairAccount,
  useProviderNames,
  useRemoveAccount,
  useAccountIntegrations,
} from './useIntegrations.ts';
import { KindIcon } from '~/shared/kinds.tsx';
import { ChannelLink } from '~/shared/ChannelSelect.tsx';

/** The account's name, as its provider gives it. */
export const AccountTitle = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const account = useAccount(contentId);

  if (account.isPending) return <Skeleton className="h-5 w-40" />;

  return account.data?.name ?? account.error?.message ?? t('no-such-account', 'No such account');
};

/** Under the name: what the account is, and whether its provider last answered. */
export const AccountSubtitle = ({ contentId }: TRecordSlotProps) => {
  const names = useProviderNames();
  const { data: account } = useAccount(contentId);

  if (!account) return null;

  return (
    <>
      <StatusBadge status={account.status} checkedAt={account.checkedAt} />
      <span className="flex items-center gap-1.5">
        <KindIcon kind={account.provider} />
        {names[account.provider]}
      </span>
    </>
  );
};

/** A phone line, which knows itself whether a channel takes its calls. */
const isPhone = (account: Account) => account.provider === 'call' || account.provider === 'callpro';

/** The draft that adds the account to channels. */
const useAddToChannel = () => {
  const { openNew } = useOpenRecord();

  return (account: Account) =>
    openNew(INTEGRATION_TYPE, {
      kind: account.provider,
      accountId: account.id,
      name: account.name,
    });
};

/** Whether no channel takes the account's conversations, as far as the member can tell. */
const useInNoChannel = (account: Account) => {
  const phone = isPhone(account);
  const canManage = useCanConnect();
  const joined = useAccountIntegrations(account.id);

  const { data: settings } = useQuery({
    ...orpc.integrations.call.settings.queryOptions({ input: { accountId: account.id } }),
    enabled: phone && canManage,
  });

  return phone ? settings?.inChannel === false : joined?.length === 0;
};

/** What the account needs before its conversations come in: a repair, or a channel. */
const AccountStep = ({ account }: { account: Account }) => {
  const { t } = useTranslation('frontline');
  const canManage = useCanConnect();
  const canAdd = useCanAddToChannel(account.id);
  const inNoChannel = useInNoChannel(account);
  const addToChannel = useAddToChannel();
  const repair = useRepairAccount();

  if (account.status === 'broken')
    return (
      <RecordNextStep
        tone="warning"
        text={
          canManage
            ? t('account-broken', 'Check the connection, then run Repair')
            : t('ask-to-repair', 'Ask an integration manager to repair this account.')
        }
      >
        {canManage && (
          <>
            <Button
              size="lg"
              disabled={repair.isPending}
              onClick={() => repair.mutate({ id: account.id })}
            >
              {t('repair', 'Repair')}
            </Button>
            <Link
              to={integrationPage(account.provider)}
              className={buttonVariants({ variant: 'outline', size: 'lg' })}
            >
              {t('connection', 'Connection')}
            </Link>
          </>
        )}
      </RecordNextStep>
    );

  if (!inNoChannel || !canManage) return null;

  return (
    <RecordNextStep
      tone="warning"
      text={
        isPhone(account)
          ? t(
              'phone-in-no-channel',
              'In no channel, so its calls are dropped: add it to a channel to keep them',
            )
          : t('in-no-channel', 'In no channel yet')
      }
    >
      {canAdd && (
        <Button size="lg" onClick={() => addToChannel(account)}>
          {t('add-to-channel', 'Add to a channel')}
        </Button>
      )}
    </RecordNextStep>
  );
};

export const AccountSummary = ({ contentId }: TRecordSlotProps) => {
  const { data: account } = useAccount(contentId);

  if (!account) return null;

  return <AccountStep account={account} />;
};

/** The header's menu: add the account to a channel, repair it, or disconnect it. */
export const AccountActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const account = useAccount(contentId).data;
  const repair = useRepairAccount();
  const canAdd = useCanAddToChannel(contentId);
  const addToChannel = useAddToChannel();
  const remove = useRemoveAccount();

  const canManage = useCanConnect();

  if (!account || !canManage) return null;

  return (
    <ActionsMenu
      trigger={
        <Button variant="ghost" size="icon" aria-label={t('account-menu', 'Account actions')}>
          <IconDots />
        </Button>
      }
      actions={[
        ...(canAdd
          ? [
              {
                value: 'channel',
                icon: <IconCircles />,
                label: t('add-to-channel', 'Add to a channel'),
                onSelect: () => addToChannel(account),
              },
            ]
          : []),
        ...(account.provider === 'whatsapp'
          ? [
              {
                value: 'reconnect',
                icon: <IconKey />,
                label: t('wa-reconnect', 'Reconnect WhatsApp'),
                onSelect: () =>
                  openNew(ACCOUNT_TYPE, { provider: 'whatsapp', reconnectId: account.id }),
              },
            ]
          : []),
        {
          value: 'repair',
          icon: <IconRefresh />,
          label: t('repair', 'Repair'),
          onSelect: () => repair.mutate({ id: account.id }),
        },
        {
          value: 'remove',
          icon: <IconTrash />,
          label: t('disconnect', 'Disconnect'),
          onSelect: () => void remove(account),
        },
      ]}
    />
  );
};

/** The channels that take the account's conversations. */
const AccountChannelRow = ({ id }: { id: string }) => {
  const { t } = useTranslation('frontline');
  const joined = useAccountIntegrations(id) ?? [];

  if (joined.length === 0) return null;

  return (
    <InfoRow icon={IconCircles} label={t('channels', 'Channels')}>
      <span className="flex min-w-0 flex-wrap gap-1">
        {joined.map((integration) => (
          <ChannelLink key={integration.id} id={integration.channelId} />
        ))}
      </span>
    </InfoRow>
  );
};

/** The Detail tab: the account's channels and health, then what its provider adds. */
export const AccountDetail = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const canManage = useCanConnect();
  const account = useAccount(contentId);

  if (account.isPending) return <Spinner area="lg" />;

  if (!account.data)
    return (
      <PanelError>{account.error?.message ?? t('no-such-account', 'No such account')}</PanelError>
    );

  const { data } = account;

  return (
    <div key={data.id}>
      <PanelSection title={t('general', 'General')}>
        <AccountChannelRow id={data.id} />
        <InfoRow icon={IconCalendarCheck} label={t('checked-at', 'Checked at')}>
          {data.checkedAt ? format.dateTime(data.checkedAt) : t('never', 'Never')}
        </InfoRow>
        {isMeta(data) && (
          <InfoRow icon={IconBrandFacebook} label={t('connected-through', 'Connected through')}>
            {data.connectionId
              ? t('facebook-connection', "erxes's Facebook connection")
              : t(
                  'facebook-connection-before',
                  "Frontline's own login: connect again to move it to erxes's Facebook connection",
                )}
          </InfoRow>
        )}
      </PanelSection>
      {data.provider === 'whatsapp' && <WhatsAppDetails data={data} />}
      {canManage && isMeta(data) && <MetaPermissions account={data} />}
      {canManage && data.provider === 'telegram' && <TelegramWebhook account={data} />}
      {canManage && data.provider === 'discord' && <DiscordInvite account={data} />}
      {canManage && isPhone(data) && <PhoneSettings account={data} />}
    </div>
  );
};

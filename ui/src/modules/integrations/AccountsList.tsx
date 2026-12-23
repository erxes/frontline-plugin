import {
  IconCalendarCheck,
  IconCircles,
  IconHeartbeat,
  IconLetterCase,
  IconPlugConnected,
  IconRefresh,
  IconRobot,
  IconTrash,
} from '@tabler/icons-react';
import {
  Button,
  RecordTable,
  type RecordTableColumnDef,
  RecordTableInlineCell,
  useOpenRecord,
} from 'erxes-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ACCOUNT_TYPE, INTEGRATION_TYPE, META_BOT_TYPE } from '~/plugin.ts';
import { KindIcon } from '~/shared/kinds.tsx';
import { AccountChannels } from './AccountChannels.tsx';
import { ListEmpty } from '~/shared/List.tsx';
import { RowActions, TextCell } from '~/shared/Records.tsx';
import { DateCell, Rows } from '~/shared/Table.tsx';
import { StatusBadge } from './parts.tsx';
import {
  type Account,
  type Bot,
  type Provider,
  isMeta,
  useAccounts,
  useCanAddToChannel,
  useBots,
  useRepairAccount,
  useProviderNames,
  useRemoveAccount,
} from './useIntegrations.ts';

type Row = Account & { bot: Bot | undefined };

const MoreCell = ({ row }: { row: Row }) => {
  const { t } = useTranslation('frontline');
  const { open, openNew } = useOpenRecord();
  const repair = useRepairAccount();
  const canAdd = useCanAddToChannel(row.id);
  const remove = useRemoveAccount();

  const bot = isMeta(row)
    ? row.bot
      ? [
          {
            value: 'bot',
            icon: <IconRobot />,
            label: t('open-bot', 'Open bot'),
            onSelect: () => open({ contentType: META_BOT_TYPE, contentId: row.bot?.id ?? '' }),
          },
        ]
      : [
          {
            value: 'bot',
            icon: <IconRobot />,
            label: t('set-up-bot', 'Set up a bot'),
            onSelect: () => openNew(META_BOT_TYPE, { accountId: row.id }),
          },
        ]
    : [];

  return (
    <RowActions
      label={t('account-actions', 'Actions for {{name}}', { name: row.name })}
      actions={[
        ...(canAdd
          ? [
              {
                value: 'channel',
                icon: <IconCircles />,
                label: t('add-to-channel', 'Add to a channel'),
                onSelect: () =>
                  openNew(INTEGRATION_TYPE, {
                    kind: row.provider,
                    accountId: row.id,
                    name: row.name,
                  }),
              },
            ]
          : []),
        ...bot,
        {
          value: 'repair',
          icon: <IconRefresh />,
          label: t('repair', 'Repair'),
          onSelect: () => repair.mutate({ id: row.id }),
        },
        {
          value: 'remove',
          icon: <IconTrash />,
          label: t('disconnect', 'Disconnect'),
          onSelect: () => void remove(row),
        },
      ]}
    />
  );
};

/**
 * A cell that opens the record `contentType` with its `icon` and `label`, or reads empty without
 * one.
 */
const OpenCell = ({
  label,
  icon,
  contentType,
  contentId,
}: {
  label: string | undefined;
  icon?: ReactNode;
  contentType: string;
  contentId: string;
}) => {
  const { open } = useOpenRecord();

  if (!label) return <TextCell value={null} />;

  return (
    <RecordTableInlineCell>
      <Button
        variant="ghost"
        className="w-full justify-start"
        onClick={() => open({ contentType, contentId })}
      >
        {icon}
        <span className="truncate">{label}</span>
      </Button>
    </RecordTableInlineCell>
  );
};

const useColumns = (canManage: boolean): RecordTableColumnDef<Row>[] => {
  const { t } = useTranslation('frontline');
  const names = useProviderNames();

  const actions: RecordTableColumnDef<Row>[] = [
    {
      id: 'more',
      header: () => <RecordTable.ColumnSelector />,
      cell: ({ row }) => <MoreCell row={row.original} />,
      size: 33,
    },
  ];

  return [
    ...(canManage ? actions : []),
    {
      id: 'name',
      header: () => <RecordTable.InlineHead label={t('name', 'Name')} icon={IconLetterCase} />,
      cell: ({ row }) => (
        <OpenCell
          label={row.original.name}
          icon={<KindIcon kind={row.original.provider} />}
          contentType={ACCOUNT_TYPE}
          contentId={row.original.id}
        />
      ),
      size: 240,
    },
    {
      id: 'provider',
      header: () => <RecordTable.InlineHead label={t('type', 'Type')} icon={IconPlugConnected} />,
      cell: ({ row }) => <TextCell value={names[row.original.provider]} />,
      size: 170,
    },
    {
      id: 'channels',
      header: () => <RecordTable.InlineHead label={t('channels', 'Channels')} icon={IconCircles} />,
      cell: ({ row }) => <AccountChannels accountId={row.original.id} />,
      size: 260,
    },
    {
      id: 'status',
      header: () => <RecordTable.InlineHead label={t('status', 'Status')} icon={IconHeartbeat} />,
      cell: ({ row }) => (
        <RecordTableInlineCell>
          <StatusBadge status={row.original.status} checkedAt={row.original.checkedAt} />
        </RecordTableInlineCell>
      ),
      size: 130,
    },
    {
      id: 'bot',
      header: () => <RecordTable.InlineHead label={t('bot', 'Bot')} icon={IconRobot} />,
      cell: ({ row }) => (
        <OpenCell
          label={row.original.bot?.name}
          contentType={META_BOT_TYPE}
          contentId={row.original.bot?.id ?? ''}
        />
      ),
      size: 200,
    },
    {
      id: 'checkedAt',
      header: () => (
        <RecordTable.InlineHead label={t('checked-at', 'Checked at')} icon={IconCalendarCheck} />
      ),
      cell: ({ row }) =>
        row.original.checkedAt ? (
          <DateCell date={row.original.checkedAt} />
        ) : (
          <TextCell value={null} />
        ),
      size: 140,
    },
  ];
};

const ProviderTotals = ({ rows, providers }: { rows: Row[]; providers: Provider[] }) => {
  const names = useProviderNames();

  return (
    <p className="mx-3 text-xs text-muted-foreground">
      {providers
        .map(
          (provider) =>
            `${names[provider]} · ${rows.filter((row) => row.provider === provider).length}`,
        )
        .join(' / ')}
    </p>
  );
};

/**
 * The organisation's connected accounts of `providers`: pages and Instagram accounts with the bot
 * each runs, bots, mailboxes or phone lines. A name opens the account; a row's menu adds it to a
 * channel, sets up a page's bot, repairs it or disconnects it.
 */
export const AccountsList = ({ providers }: { providers: Provider[] }) => {
  const { t } = useTranslation('frontline');
  const accounts = useAccounts();
  const bots = useBots();
  const columns = useColumns(accounts.data?.canManage ?? false);

  if (!accounts.isEnabled)
    return (
      <p role="alert" className="m-3 text-sm text-muted-foreground">
        {t('accounts-restricted', 'You need permission to view integration accounts.')}
      </p>
    );

  const rows = (accounts.data?.accounts ?? [])
    .filter((account) => providers.includes(account.provider))
    .map((account) => ({
      ...account,
      bot: bots.data?.find((bot) => bot.accountId === account.id),
    }));

  return (
    <>
      {rows.length > 0 && providers.length > 1 && (
        <ProviderTotals rows={rows} providers={providers} />
      )}
      {accounts.error ? (
        <p role="alert" className="m-3 text-sm text-destructive-text">
          {accounts.error.message}
        </p>
      ) : !accounts.isPending && rows.length === 0 ? (
        <ListEmpty
          icon={<IconPlugConnected />}
          title={t('no-accounts-connected', 'No accounts connected')}
          description={t(
            'connect-accounts-description',
            'Connect your pages, bots, mailboxes and phone lines to answer them in the inbox',
          )}
        />
      ) : (
        <RecordTable.Provider
          tableId="frontline_integration_accounts"
          columns={columns}
          data={rows}
          stickyColumns={['more', 'name']}
          className="m-3"
        >
          <Rows isPending={accounts.isPending} skeletons={3} />
        </RecordTable.Provider>
      )}
    </>
  );
};

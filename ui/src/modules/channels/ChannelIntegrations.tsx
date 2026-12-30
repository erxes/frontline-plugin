import { IconMessageCirclePlus, IconSettings } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  buttonVariants,
  Popover,
  RecordTableInlineCell,
  useOpenRecord,
  RecordLink,
} from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AgentChip } from '@/agents/AgentChip.tsx';
import type { Integration } from '@/inbox/queries.ts';
import { ConnectMenu, useCanConnect } from '@/integrations/ConnectMenu.tsx';
import { messengerPath } from '@/messenger/queries.ts';
import { useChannelConnections } from '@/integrations/kindText.ts';
import { StatusBadge } from '@/integrations/parts.tsx';
import { useAccounts } from '@/integrations/useIntegrations.ts';
import { ACCOUNT_TYPE, INTEGRATION_TYPE } from '~/plugin.ts';
import { KindIcon, useKindNames } from '~/shared/kinds.tsx';
import { integrationsQuery } from '~/shared/reference.ts';
import type { Channel } from './useChannels.ts';
import { RecordRow, RecordRows, TabBody } from '~/shared/RecordRows.tsx';

/** The channel's integrations, grouped by kind in the order they were first added. */
const useKinds = (channelId: string) =>
  Map.groupBy(useChannelConnections(channelId) ?? [], (integration) => integration.kind);

export const useIntegrationCount = (channelId: string) => useChannelConnections(channelId)?.length;

/**
 * The list's Integrations cell: one chip per kind, its icon and how many, as the old channel list
 * showed them. It opens the integrations themselves, each leading to its side panel, and closes
 * once one opens there.
 */
export const IntegrationBadges = ({ channelId }: { channelId: string }) => {
  const { t } = useTranslation('frontline');
  const names = useKindNames();
  const kinds = useKinds(channelId);
  const [shown, setShown] = useState(false);

  if (kinds.size === 0) return <RecordTableInlineCell />;

  return (
    <Popover open={shown} onOpenChange={setShown}>
      <RecordTableInlineCell.Trigger
        variant="field"
        aria-label={t('channel-integrations', 'Integrations: {{kinds}}', {
          kinds: [...kinds]
            .map(([kind, integrations]) => `${names[kind] ?? kind} ${integrations.length}`)
            .join(', '),
        })}
      >
        <span className="flex gap-1">
          {[...kinds].map(([kind, integrations]) => (
            <span
              key={kind}
              title={names[kind] ?? kind}
              className="inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-xs tabular-nums"
            >
              <KindIcon kind={kind} className="size-3.5" />
              {integrations.length}
            </span>
          ))}
        </span>
      </RecordTableInlineCell.Trigger>
      {/* Its links open the side panel, which the list would otherwise stay over. */}
      <RecordTableInlineCell.Content onClickCapture={() => setShown(false)}>
        <span className="flex flex-col p-1">
          {[...kinds.values()].flat().map((integration) => (
            <IntegrationLink key={integration.id} integration={integration} />
          ))}
        </span>
      </RecordTableInlineCell.Content>
    </Popover>
  );
};

/** A messenger's settings page, for the admins of its channel. */
const MessengerSettings = ({ integration }: { integration: Integration }) => {
  const { t } = useTranslation('frontline');

  if (!integration.canManage || integration.kind !== 'messenger') return null;

  return (
    <Link
      to={messengerPath(integration.id)}
      aria-label={t('messenger-settings-of', 'Settings of {{name}}', { name: integration.name })}
      title={t('messenger-settings', 'Messenger settings')}
      className={buttonVariants({ variant: 'ghost', size: 'icon' })}
    >
      <IconSettings />
    </Link>
  );
};

/** One integration of a kind: its tinted icon and name, a link to it. */
const IntegrationLink = ({ integration }: { integration: Integration }) => (
  <span className="flex min-w-0 items-center">
    <RecordLink
      look="row"
      record={{ contentType: INTEGRATION_TYPE, contentId: integration.id }}
      title={integration.name}
    >
      <KindIcon kind={integration.kind} />
      <span className="min-w-0 flex-1 truncate">{integration.name}</span>
    </RecordLink>
    <MessengerSettings integration={integration} />
  </span>
);

/** Whether the account behind an integration still works, a link to the account. */
const AccountHealth = ({ id }: { id: string }) => {
  const { t } = useTranslation('frontline');
  const accounts = useAccounts();
  const account = accounts.data?.accounts.find((row) => row.id === id);

  if (!accounts.isEnabled || !account) return null;

  return (
    <RecordLink record={{ contentType: ACCOUNT_TYPE, contentId: id }} title={account.name}>
      <StatusBadge status={account.status} checkedAt={account.checkedAt} />
      <span className="sr-only">
        {t('account-health', 'Account health for {{name}}', { name: account.name })}
      </span>
    </RecordLink>
  );
};

/** One integration of the channel's list: its kind, who answers it, and whether it works. */
const IntegrationRow = ({ integration }: { integration: Integration }) => {
  const { t } = useTranslation('frontline');
  const names = useKindNames();
  const closed = !integration.isConnected || !integration.isActive;

  return (
    <RecordRow
      record={{ contentType: INTEGRATION_TYPE, contentId: integration.id }}
      icon={<KindIcon kind={integration.kind} />}
      name={integration.name}
      closed={closed}
      details={
        integration.kind === 'facebook'
          ? t('facebook-sources', 'Facebook Messenger and post comments')
          : (names[integration.kind] ?? integration.kind)
      }
      action={
        <>
          {integration.isActive && <AgentChip integration={integration} />}
          {integration.accountId && integration.isConnected && (
            <AccountHealth id={integration.accountId} />
          )}
          {!integration.isConnected ? (
            <StatusBadge status="disconnected" />
          ) : integration.isActive ? (
            !integration.accountId && <Badge variant="success">{t('active', 'Active')}</Badge>
          ) : (
            <Badge variant="secondary">{t('archived', 'Archived')}</Badge>
          )}
          <MessengerSettings integration={integration} />
        </>
      }
    />
  );
};

/**
 * Every integration of the channel, or of its one `kind`, a row each with its mark, name, kind and
 * state, opening it in the side panel. A channel with none says so.
 */
export const ChannelIntegrationList = ({
  channelId,
  kind,
}: {
  channelId: string;
  kind?: string;
}) => {
  const { t } = useTranslation('frontline');

  const { data, error, isPending } = useQuery(integrationsQuery);

  const integrations = (useChannelConnections(channelId) ?? []).filter(
    (row) => !kind || row.kind === kind,
  );

  const inactive = (data ?? []).filter(
    (row) =>
      row.channelId === channelId &&
      (!kind || row.kind === kind) &&
      (!row.isActive || !row.isConnected),
  );

  return (
    <>
      <RecordRows
        loading={isPending}
        error={error}
        empty={integrations.length === 0 && inactive.length === 0}
        none={
          kind
            ? t('no-kind-in-channel', 'None in this channel yet.')
            : t('no-channel-integrations', 'No conversations come into this channel yet.')
        }
      >
        {integrations.map((integration) => (
          <IntegrationRow key={integration.id} integration={integration} />
        ))}
      </RecordRows>
      {inactive.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer py-1">
            {t('inactive-connections', 'Archived and disconnected')} · {inactive.length}
          </summary>
          <RecordRows empty={false}>
            {inactive.map((integration) => (
              <IntegrationRow key={integration.id} integration={integration} />
            ))}
          </RecordRows>
        </details>
      )}
    </>
  );
};

/**
 * The Integrations tab's body: every page, bot and mailbox the channel takes conversations
 * through. Its admins add a website messenger here, connect an account straight into it, or add
 * one connected before.
 */
export const ChannelIntegrations = ({ channel }: { channel: Channel }) => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const canConnect = useCanConnect();

  return (
    <TabBody>
      {channel.canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => openNew(INTEGRATION_TYPE, { channelId: channel.id })}
          >
            <IconMessageCirclePlus />
            {t('add-messenger', 'Add messenger')}
          </Button>
          {canConnect && <ConnectMenu channelId={channel.id} />}
        </div>
      )}
      <ChannelIntegrationList channelId={channel.id} />
    </TabBody>
  );
};

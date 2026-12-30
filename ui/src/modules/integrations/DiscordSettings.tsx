import {
  IconAlertTriangle,
  IconCircles,
  IconExternalLink,
  IconMessages,
  IconServer,
} from '@tabler/icons-react';
import type { InferClientOutputs } from '@orpc/client';
import type { Client } from '@frontline/api';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, buttonVariants, cn, PanelField, PanelSection, Spinner } from 'erxes-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { orpc } from '~/orpc.ts';
import { useOptimistic } from '~/shared/hooks.ts';
import { InfoRow, ReadOnly } from '~/shared/Panel.tsx';
import { Badges, PickerField } from '~/shared/Pickers.tsx';
import { channelsQuery, integrationsQuery } from '~/shared/reference.ts';
import { DISCORD_PORTAL } from './ConnectFields.tsx';
import type { Account } from './useIntegrations.ts';

type Discord = InferClientOutputs<Client>['integrations']['discord'];

type Live = Discord['channels'];

type Settings = Discord['settings'];

/**
 * What the bot does in a server: read and send in its channels and threads, and manage messages.
 * Discord's permission bits 10, 11, 13, 16, 34 and 38, as the old plugin asked for them.
 */
const DISCORD_PERMISSIONS = String(2 ** 10 + 2 ** 11 + 2 ** 13 + 2 ** 16 + 2 ** 34 + 2 ** 38);

/** What frontline keeps on a Discord bot's account. */
const DiscordConfig = z.object({ applicationId: z.string() });

/**
 * The bot's application. A bot connected before frontline kept that id has the bot's own, which
 * is the application's for most bots, as the old plugin fell back to.
 */
const applicationOf = (account: Account) =>
  DiscordConfig.safeParse(account.config).data?.applicationId ?? account.externalId;

/** Discord's page that adds the bot to a server. */
const inviteOf = (account: Account) => {
  const url = new URL('https://discord.com/oauth2/authorize');

  url.searchParams.set('client_id', applicationOf(account));
  url.searchParams.set('permissions', DISCORD_PERMISSIONS);
  url.searchParams.set('scope', 'bot');

  return url.toString();
};

/** A warning on its own, or `inSection`, which has the panel's margins already. */
const Warning = ({ inSection, children }: { inSection?: boolean; children: ReactNode }) => (
  <p
    role="alert"
    className={cn(
      'flex items-center gap-2 text-xs text-destructive-text',
      inSection ? 'py-1.5' : 'p-3',
    )}
  >
    <IconAlertTriangle className="size-4 shrink-0" />
    <span className="min-w-0 break-words">{children}</span>
  </p>
);

const DiscordLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    className={buttonVariants({ variant: 'ghost', size: 'sm' })}
  >
    <IconExternalLink />
    {children}
  </a>
);

/** The servers the bot is in, the link that adds it to one, and its Message Content intent. */
const Servers = ({ account, live }: { account: Account; live?: Live }) => {
  const { t } = useTranslation('frontline');

  return (
    <PanelSection title={t('servers', 'Servers')}>
      {live && (
        <InfoRow icon={IconServer} label={t('bot-is-in', 'The bot is in')}>
          {live.servers.length ? (
            <Badges labels={live.servers.map(({ name }) => name)} max={5} />
          ) : (
            t('discord-no-server', 'No server yet: invite it to one')
          )}
        </InfoRow>
      )}
      <InfoRow icon={IconServer} label={t('invite', 'Invite')}>
        <DiscordLink href={inviteOf(account)}>
          {t('discord-add-bot-to-server', 'Add this bot to a server')}
        </DiscordLink>
      </InfoRow>
      {live && (
        <InfoRow icon={IconMessages} label={t('message-content-intent', 'Message Content intent')}>
          <Badge variant={live.messageContent ? 'success' : 'secondary'}>
            {live.messageContent ? t('on', 'On') : t('off', 'Off')}
          </Badge>
          {!live.messageContent && (
            <DiscordLink href={`${DISCORD_PORTAL}/${applicationOf(account)}/bot`}>
              {t('turn-on-in-discord', 'Turn it on in Discord')}
            </DiscordLink>
          )}
        </InfoRow>
      )}
    </PanelSection>
  );
};

/**
 * Saves an integration's picks, shown at once. Quick picks go one after another, each on top of
 * the last, and the settings load again once none is on its way.
 */
const useSetChannels = (account: Account, live?: Live) => {
  const queryClient = useQueryClient();

  const queryKey = orpc.integrations.discord.settings.queryKey({
    input: { accountId: account.id },
  });

  const mutationKey = orpc.integrations.discord.setChannels.mutationKey();

  const optimistic = useOptimistic<{ integrationId: string; externalIds: string[] }>(
    [queryKey],
    (client, { integrationId, externalIds }) => {
      client.setQueryData(queryKey, (settings) => {
        if (!settings) return settings;

        const known = [...settings.picks, ...(live?.channels ?? [])];

        const picked = externalIds.flatMap((externalId) => {
          const channel = known.find((one) => one.externalId === externalId);

          return channel
            ? [{ externalId, name: channel.name, serverName: channel.serverName, integrationId }]
            : [];
        });

        return {
          ...settings,
          picks: [
            ...settings.picks.filter((pick) => pick.integrationId !== integrationId),
            ...picked,
          ],
        };
      });
    },
  );

  return useMutation(
    orpc.integrations.discord.setChannels.mutationOptions({
      ...optimistic,
      scope: { id: `frontline-discord-channels-${account.id}` },
      onSettled: () => {
        if (queryClient.isMutating({ mutationKey }) <= 1) optimistic.onSettled();
      },
    }),
  );
};

/** The Discord channels one of the bot's inbox channels reads in full. */
const ChannelPicks = ({
  label,
  picks,
  live,
  error,
  taken,
  onChange,
}: {
  label: string;
  picks: Settings['picks'];
  live?: Live;
  error: Error | null;
  /** The ones another inbox channel reads. */
  taken: Set<string>;
  onChange: (externalIds: string[]) => void;
}) => {
  const { t } = useTranslation('frontline');
  const free = (live?.channels ?? []).filter((channel) => !taken.has(channel.externalId));
  const listed = new Set(free.map((channel) => channel.externalId));
  // One server needs no name beside each channel, which leaves long channel names their room.
  const oneServer = live?.servers.length === 1;

  const options = [
    // One the bot can no longer see stays, so it can be taken off.
    ...picks.filter((pick) => !listed.has(pick.externalId)),
    ...free,
  ].map((channel) => ({
    value: channel.externalId,
    label: `#${channel.name}`,
    hint: [
      oneServer ? null : channel.serverName,
      'categoryName' in channel ? channel.categoryName : null,
    ]
      .filter(Boolean)
      .join(' · '),
  }));

  return (
    <PanelField icon={IconCircles} label={label}>
      <span className="flex min-w-0 flex-col items-start gap-1">
        <PickerField
          multiple
          label={t('discord-channels', 'Discord channels')}
          placeholder={t('discord-mentions-only', 'Only messages that mention the bot')}
          display={<Badges labels={picks.map(({ name }) => `#${name}`)} max={8} />}
          options={options}
          loading={!live && !error}
          error={error}
          value={picks.map(({ externalId }) => externalId)}
          onValueChange={onChange}
        />
        {options.length > 1 && (
          <span className="flex gap-1">
            {picks.length < options.length && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onChange(options.map(({ value }) => value))}
              >
                {t('pick-all', 'Pick all')}
              </Button>
            )}
            {picks.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => onChange([])}>
                {t('clear', 'Clear')}
              </Button>
            )}
          </span>
        )}
      </span>
    </PanelField>
  );
};

/** What keeps the picked channels from reaching the inbox in full. */
const PickWarnings = ({ picks, live }: { picks: Settings['picks']; live: Live }) => {
  const { t } = useTranslation('frontline');
  const picked = new Set(picks.map(({ externalId }) => externalId));

  // As Discord's own settings name them.
  const names = {
    ViewChannel: t('discord-view-channels', 'View Channels'),
    ReadMessageHistory: t('discord-read-history', 'Read Message History'),
    SendMessages: t('discord-send-messages', 'Send Messages'),
    SendMessagesInThreads: t('discord-send-in-threads', 'Send Messages in Threads'),
  };

  return (
    <>
      {picks.length > 0 && !live.messageContent && (
        <Warning inSection>
          {t(
            'discord-content-off',
            'The Message Content intent is off, so picked channels bring in only messages that mention the bot. Turn it on in Discord; frontline follows within a minute.',
          )}
        </Warning>
      )}
      {live.channels
        .filter((channel) => picked.has(channel.externalId) && channel.missing.length > 0)
        .map((channel) => (
          <Warning inSection key={channel.externalId}>
            {t('discord-missing-permissions', 'In #{{channel}} the bot is not allowed: {{list}}', {
              channel: channel.name,
              list: channel.missing.map((need) => names[need]).join(', '),
            })}
          </Warning>
        ))}
    </>
  );
};

/**
 * A Discord bot's servers, what Discord allows it, and the server channels each of its inbox
 * channels reads in full. Without a pick the inbox gets direct messages and mentions.
 */
export const DiscordSettings = ({ account }: { account: Account }) => {
  const { t } = useTranslation('frontline');
  const input = { accountId: account.id };
  const settings = useQuery(orpc.integrations.discord.settings.queryOptions({ input }));

  // The member turns the intent on, or invites the bot, in Discord's tab and comes back.
  const live = useQuery(
    orpc.integrations.discord.channels.queryOptions({ input, refetchOnWindowFocus: 'always' }),
  );

  const channels = useQuery(channelsQuery).data?.channels ?? [];

  const integrations = (useQuery(integrationsQuery).data ?? []).filter(
    (integration) => integration.accountId === account.id && integration.isActive,
  );

  const set = useSetChannels(account, live.data);

  if (settings.isPending) return <Spinner area="lg" />;

  const picks = settings.data?.picks ?? [];

  return (
    <>
      {settings.data?.inChannel === false && (
        <Warning>
          {t(
            'discord-in-no-channel',
            'In no channel, so its messages are dropped: add it to a channel to keep them',
          )}
        </Warning>
      )}
      {(settings.error ?? live.error) && (
        <Warning>{(settings.error ?? live.error)?.message}</Warning>
      )}
      {account.error && account.error !== live.error?.message && <Warning>{account.error}</Warning>}
      <Servers account={account} live={live.data} />
      {integrations.length > 0 && settings.data && (
        <PanelSection title={t('discord-channels-read', 'Discord channels read in full')}>
          {live.data && <PickWarnings picks={picks} live={live.data} />}
          {integrations.map((integration) => {
            const channel = channels.find((one) => one.id === integration.channelId);

            return (
              <ReadOnly key={integration.id} when={!integration.canManage}>
                <ChannelPicks
                  label={channel?.name ?? integration.name}
                  picks={picks.filter((pick) => pick.integrationId === integration.id)}
                  taken={
                    new Set(
                      picks
                        .filter((pick) => pick.integrationId !== integration.id)
                        .map(({ externalId }) => externalId),
                    )
                  }
                  live={live.data}
                  error={live.error}
                  onChange={(externalIds) =>
                    set.mutate({ integrationId: integration.id, externalIds })
                  }
                />
              </ReadOnly>
            );
          })}
          <p className="pt-1 text-xs text-muted-foreground">
            {integrations.length > 1
              ? t(
                  'discord-picks-split',
                  'Every message in a picked channel and its threads reaches the inbox. Once you pick one, each Discord conversation shows only in the channel that reads it.',
                )
              : t(
                  'discord-picks-hint',
                  'Every message in a picked channel and its threads reaches the inbox. Direct messages and mentions of the bot always do.',
                )}
          </p>
        </PanelSection>
      )}
    </>
  );
};

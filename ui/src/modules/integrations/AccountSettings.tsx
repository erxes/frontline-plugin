import {
  IconAlertTriangle,
  IconExternalLink,
  IconKey,
  IconLink,
  IconListNumbers,
  IconServer,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { buttonVariants, PanelSection, Spinner, useFormat } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { InstallCode } from '~/shared/InstallCode.tsx';
import { orpc } from '~/orpc.ts';
import { InfoRow, PanelError } from '~/shared/Panel.tsx';
import { CallProSettings } from './CallProSettings.tsx';
import { PbxSettings } from './PbxSettings.tsx';
import { type Account } from './useIntegrations.ts';

/**
 * What the bot does in a server: read and send in its channels and threads, and manage messages.
 * Discord's permission bits 10, 11, 13, 16, 34 and 38, as the old plugin asked for them.
 */
const DISCORD_PERMISSIONS = String(2 ** 10 + 2 ** 11 + 2 ** 13 + 2 ** 16 + 2 ** 34 + 2 ** 38);

/** What frontline keeps on a Discord bot's account. */
const DiscordConfig = z.object({ applicationId: z.string() });

/**
 * Discord's page that adds the bot to a server, by its application's id. A bot connected before
 * frontline kept that id has the bot's own, which is the application's for most bots, as the old
 * plugin fell back to.
 */
export const DiscordInvite = ({ account }: { account: Account }) => {
  const { t } = useTranslation('frontline');
  const url = new URL('https://discord.com/oauth2/authorize');

  url.searchParams.set(
    'client_id',
    DiscordConfig.safeParse(account.config).data?.applicationId ?? account.externalId,
  );
  url.searchParams.set('permissions', DISCORD_PERMISSIONS);
  url.searchParams.set('scope', 'bot');

  return (
    <PanelSection title={t('servers', 'Servers')}>
      <InfoRow icon={IconServer} label={t('invite', 'Invite')}>
        <a
          href={url.toString()}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: 'ghost' })}
        >
          <IconExternalLink />
          {t('discord-add-bot-to-server', 'Add this bot to a server')}
        </a>
      </InfoRow>
    </PanelSection>
  );
};

/** What Telegram last said about delivering the bot's updates here. */
export const TelegramWebhook = ({ account }: { account: Account }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  const webhook = useQuery(
    orpc.integrations.telegram.webhookInfo.queryOptions({ input: { id: account.id } }),
  ).data;

  if (!webhook) return null;

  return (
    <PanelSection title={t('webhook', 'Webhook')}>
      <InfoRow icon={IconLink} label={t('address', 'Address')}>
        <InstallCode secret code={webhook.url} label={t('webhook-address', 'Webhook address')} />
      </InfoRow>
      <InfoRow icon={IconListNumbers} label={t('waiting-updates', 'Waiting updates')}>
        {webhook.pendingUpdateCount}
      </InfoRow>
      {webhook.lastErrorMessage && (
        <InfoRow icon={IconAlertTriangle} label={t('last-error', 'Last error')}>
          {webhook.lastErrorAt && format.dateTime(webhook.lastErrorAt)}{' '}
          {t('webhook-repair', 'Check the webhook address and run Repair.')}
        </InfoRow>
      )}
    </PanelSection>
  );
};

/**
 * A phone account's webhook, where pbx-relay or a bridge run by hand posts its calls, and for a Grandstream PBX its settings,
 * the queues frontline follows and the members who answer it by extension.
 */
export const PhoneSettings = ({ account }: { account: Account }) => {
  const { t } = useTranslation('frontline');

  const { data: settings, error } = useQuery(
    orpc.integrations.call.settings.queryOptions({ input: { accountId: account.id } }),
  );

  if (error)
    return (
      <PanelError>
        {t(
          'phone-settings-failed',
          'Cannot load the phone settings. Check the line and reconnect it.',
        )}
      </PanelError>
    );

  if (!settings) return <Spinner area="lg" />;

  return (
    <>
      <PanelSection title={t('webhook', 'Webhook')}>
        {settings.relayed ? (
          <InfoRow icon={IconLink} label={t('address', 'Address')}>
            {t('pbx-relayed', 'pbx-relay forwards its calls and queues here')}
          </InfoRow>
        ) : (
          <PostAddress settings={settings} />
        )}
      </PanelSection>
      {account.provider === 'call' && <PbxSettings account={account} settings={settings} />}
      {account.provider === 'callpro' && <CallProSettings account={account} settings={settings} />}
    </>
  );
};

/** Where a bridge run by hand, or CallPro, posts a line's events, and the secret it signs with. */
const PostAddress = ({
  settings,
}: {
  settings: { webhookUrl: string | null; webhookSecret: string | null };
}) => {
  const { t } = useTranslation('frontline');

  return (
    <>
      <InfoRow icon={IconLink} label={t('address', 'Address')}>
        {settings.webhookUrl ? (
          <InstallCode
            secret
            code={settings.webhookUrl}
            label={t('webhook-address', 'Webhook address')}
          />
        ) : (
          <span className="text-muted-foreground">
            {t('webhook-missing', 'None yet: connect the line again for one')}
          </span>
        )}
      </InfoRow>
      {settings.webhookSecret && (
        <InfoRow icon={IconKey} label={t('secret', 'Secret')}>
          <InstallCode secret code={settings.webhookSecret} label={t('secret', 'Secret')} />
        </InfoRow>
      )}
    </>
  );
};

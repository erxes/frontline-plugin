import {
  IconChevronRight,
  IconDots,
  IconKey,
  IconPlugConnected,
  IconSettings,
} from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import {
  Badge,
  Button,
  buttonVariants,
  CopyText,
  PanelField,
  PanelSection,
  RecordLink,
  RecordNextStep,
  Skeleton,
  Spinner,
  type TRecordSlotProps,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAccounts } from '@/integrations/useIntegrations.ts';
import { messengerPath } from '@/messenger/queries.ts';
import { orpc } from '~/orpc.ts';
import { ACCOUNT_TYPE } from '~/plugin.ts';
import { ChannelLink } from '~/shared/ChannelSelect.tsx';
import { KindIcon, useKindNames } from '~/shared/kinds.tsx';
import { MoveToChannel } from '~/shared/MoveToChannel.tsx';
import { InfoRow, PanelError, RecordMeta, TitleField } from '~/shared/Panel.tsx';
import { IntegrationMenu } from './IntegrationMenu.tsx';
import { type Integration, useIntegration, useIntegrationChange } from './queries.ts';

const useUpdate = () =>
  useMutation(orpc.integrations.update.mutationOptions(useIntegrationChange()));

/** The integration's name, renamed in place by its channel's admins. */
export const IntegrationTitle = ({ contentId }: TRecordSlotProps) => {
  const integration = useIntegration(contentId);
  const update = useUpdate();

  if (integration.isPending) return <Skeleton className="h-5 w-40" />;

  if (integration.isError) return integration.error.message;

  return (
    <TitleField
      scope={`frontline-integration.${contentId}.name`}
      value={integration.data.name}
      canEdit={integration.data.canManage}
      onSave={(name) => update.mutate({ id: contentId, name })}
    />
  );
};

/** Under the name: whether it takes messages, what kind it is and the channel they go to. */
export const IntegrationSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const names = useKindNames();
  const { data: integration } = useIntegration(contentId);

  if (!integration) return null;

  const { kind, isConnected, isActive } = integration;

  return (
    <>
      {!isConnected ? (
        <Badge variant="destructive">{t('disconnected', 'Disconnected')}</Badge>
      ) : isActive ? (
        <Badge variant="success">{t('active', 'Active')}</Badge>
      ) : (
        <Badge variant="secondary">{t('archived', 'Archived')}</Badge>
      )}
      <span className="flex items-center gap-1.5">
        <KindIcon kind={kind} />
        {names[kind] ?? kind}
      </span>
      <ChannelLink id={integration.channelId} />
    </>
  );
};

/** What its channel's admins are asked: where to move it, or whether to take messages again. */
export const IntegrationSummary = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { data: integration } = useIntegration(contentId);
  const update = useUpdate();

  if (!integration?.canManage) return null;

  return (
    <MoveToChannel
      id={contentId}
      channelId={integration.channelId}
      onMove={(channelId) => update.mutateAsync({ id: contentId, channelId })}
    >
      {!integration.isActive && (
        <RecordNextStep
          text={t('integration-archived-note', 'It takes no new messages while archived')}
        >
          <Button
            size="lg"
            disabled={update.isPending}
            onClick={() => update.mutate({ id: contentId, isActive: true })}
          >
            {t('unarchive', 'Unarchive')}
          </Button>
        </RecordNextStep>
      )}
    </MoveToChannel>
  );
};

/** The header's menu, for its channel's admins: archive, move or delete the integration. */
export const IntegrationActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const integration = useIntegration(contentId).data;

  if (!integration?.canManage) return null;

  return (
    <IntegrationMenu
      integration={integration}
      trigger={
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('integration-menu', 'Integration actions')}
        >
          <IconDots />
        </Button>
      }
    />
  );
};

/** The page, bot, mailbox or phone line behind it, for members who may see accounts. */
const AccountRow = ({ id }: { id: string }) => {
  const { t } = useTranslation('frontline');
  const account = useAccounts().data?.accounts.find((one) => one.id === id);

  if (!account) return null;

  return (
    <InfoRow icon={IconPlugConnected} label={t('account', 'Account')}>
      <RecordLink look="chip" record={{ contentType: ACCOUNT_TYPE, contentId: id }}>
        <span className="truncate">{account.name}</span>
      </RecordLink>
    </InfoRow>
  );
};

/** A website messenger's settings page, and the key its website embed carries. */
const MessengerRows = ({ integration }: { integration: Integration }) => {
  const { t } = useTranslation('frontline');

  if (integration.kind !== 'messenger' || !integration.canManage) return null;

  return (
    <>
      <PanelField icon={IconSettings} label={t('settings', 'Settings')} cell={false}>
        <Link
          to={messengerPath(integration.id)}
          className={buttonVariants({ variant: 'ghost', className: 'justify-start' })}
        >
          {t('messenger-settings-open', 'Look, hours and install code')}
          <IconChevronRight />
        </Link>
      </PanelField>
      <PanelField icon={IconKey} label={t('messenger-key', 'Messenger key')} cell={false}>
        <div className="min-w-0 px-2">
          <CopyText value={integration.publicKey}>
            <span className="truncate font-mono">••••••••</span>
          </CopyText>
        </div>
      </PanelField>
    </>
  );
};

/** The Detail tab: what the integration connects, then who added it. */
export const IntegrationDetail = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const integration = useIntegration(contentId);

  if (integration.isPending) return <Spinner area="lg" />;

  if (integration.isError) return <PanelError>{integration.error.message}</PanelError>;

  const { accountId, kind, canManage } = integration.data;

  return (
    <>
      {(accountId || (kind === 'messenger' && canManage)) && (
        <PanelSection title={t('general', 'General')}>
          <MessengerRows integration={integration.data} />
          {accountId && <AccountRow id={accountId} />}
        </PanelSection>
      )}
      <RecordMeta createdBy={integration.data.createdBy} createdAt={integration.data.createdAt} />
    </>
  );
};

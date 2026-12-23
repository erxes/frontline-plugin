import {
  IconChevronRight,
  IconCircles,
  IconDots,
  IconKey,
  IconLetterCase,
  IconPower,
  IconSettings,
  IconUser,
} from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Button,
  buttonVariants,
  CopyText,
  PanelField,
  PanelSection,
  Skeleton,
  Spinner,
  TextField,
  type TRecordSlotProps,
  useOpenRecord,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { messengerPath } from '@/messenger/queries.ts';
import { orpc } from '~/orpc.ts';
import { CHANNEL_TYPE } from '~/plugin.ts';
import { ChannelLabel } from '~/shared/ChannelSelect.tsx';
import { channelsQuery } from '~/shared/reference.ts';
import { InfoRow, ReadOnly } from '~/shared/Panel.tsx';
import { useKindNames } from '~/shared/kinds.tsx';
import { IntegrationMenu } from './IntegrationMenu.tsx';
import { type Integration, useIntegration, useIntegrationChange } from './queries.ts';
import { MemberChip } from '~/shared/Person.tsx';

/** The panel header's title: the integration's name. */
export const IntegrationTitle = ({ contentId }: TRecordSlotProps) => {
  const integration = useIntegration(contentId);

  if (integration.isPending) return <Skeleton className="h-4 w-32" />;

  return <span className="truncate">{integration.data?.name ?? integration.error?.message}</span>;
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

const Fields = ({ integration }: { integration: Integration }) => {
  const { t } = useTranslation('frontline');
  const update = useMutation(orpc.integrations.update.mutationOptions(useIntegrationChange()));
  const { open } = useOpenRecord();

  const channel = useQuery(channelsQuery).data?.channels.find(
    ({ id }) => id === integration.channelId,
  );

  const scope = `frontline-integration.${integration.id}`;
  const messenger = integration.kind === 'messenger';
  const kind = useKindNames()[integration.kind] ?? integration.kind;

  return (
    <PanelSection title={kind}>
      <ReadOnly when={!integration.canManage}>
        <PanelField icon={IconLetterCase} label={t('name', 'Name')}>
          <TextField
            scope={`${scope}.name`}
            value={integration.name}
            placeholder={t('name', 'Name')}
            onSave={(name) => {
              const next = name.trim();

              if (next && next !== integration.name)
                update.mutate({ id: integration.id, name: next });
            }}
          />
        </PanelField>
        {messenger && (
          <PanelField icon={IconSettings} label={t('settings', 'Settings')} cell={false}>
            <Link
              to={messengerPath(integration.id)}
              className={buttonVariants({
                variant: 'ghost',
                size: 'sm',
                className: 'justify-start',
              })}
            >
              {t('messenger-settings-open', 'Look, hours and install code')}
              <IconChevronRight />
            </Link>
          </PanelField>
        )}
      </ReadOnly>
      <InfoRow icon={IconPower} label={t('status', 'Status')}>
        {!integration.isConnected
          ? t('disconnected', 'Disconnected')
          : integration.isActive
            ? t('active', 'Active')
            : t('archived', 'Archived')}
      </InfoRow>
      {channel && (
        <PanelField icon={IconCircles} label={t('channel', 'Channel')} cell={false}>
          <Button
            variant="ghost"
            size="sm"
            className="justify-start"
            onClick={() => open({ contentType: CHANNEL_TYPE, contentId: channel.id })}
          >
            <ChannelLabel id={channel.id} />
          </Button>
        </PanelField>
      )}
      {messenger && integration.canManage && (
        <PanelField icon={IconKey} label={t('messenger-key', 'Messenger key')} cell={false}>
          <div className="min-w-0 px-2">
            <CopyText value={integration.publicKey}>
              <span className="truncate font-mono text-xs">••••••••</span>
            </CopyText>
          </div>
        </PanelField>
      )}
      <InfoRow icon={IconUser} label={t('created-by', 'Created by')}>
        <MemberChip id={integration.createdBy} />
      </InfoRow>
    </PanelSection>
  );
};

/** The Detail tab: the messenger's fields, and the key its website embed carries. */
export const IntegrationDetail = ({ contentId }: TRecordSlotProps) => {
  const integration = useIntegration(contentId);

  if (integration.isPending) return <Spinner area="lg" />;

  if (integration.isError)
    return (
      <p role="alert" className="p-3 text-xs text-destructive-text">
        {integration.error.message}
      </p>
    );

  return <Fields integration={integration.data} />;
};

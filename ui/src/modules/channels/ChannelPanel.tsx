import {
  IconAlignLeft,
  IconDots,
  IconIcons,
  IconInbox,
  IconTicket,
  IconTrash,
} from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import {
  Badge,
  Button,
  IconPicker,
  PanelField,
  PanelSection,
  RecordNextStep,
  Skeleton,
  Spinner,
  TextField,
  type TRecordSlotProps,
  useRecordPanel,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useChoices } from '@/tickets/queries.ts';
import { orpc } from '~/orpc.ts';
import { channelPath } from '~/shared/channelScope.ts';
import { CHANNEL_ICON } from '~/shared/icons.ts';
import { channelTicketsPath } from '~/shared/listPath.ts';
import {
  InfoRow,
  PageLink,
  PanelError,
  ReadOnly,
  RecordMeta,
  TitleField,
} from '~/shared/Panel.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import { useIntegrationCount } from './ChannelIntegrations.tsx';
import { type Channel, useChannel, useChannelChange, useDeleteChannels } from './useChannels.ts';

/** Saves one field of the channel at a time, refetching the lists after it. */
const useEditChannel = () => {
  const update = useMutation(orpc.channels.update.mutationOptions(useChannelChange()));

  return (
    channel: Channel,
    fields: { name?: string; description?: string; icon?: string | null },
  ) => update.mutate({ id: channel.id, name: channel.name, ...fields });
};

/** The channel's name, renamed in place by its admins. */
export const ChannelTitle = ({ contentId }: TRecordSlotProps) => {
  const channel = useChannel(contentId);
  const edit = useEditChannel();

  if (channel.isPending) return <Skeleton className="h-5 w-40" />;

  if (channel.isError) return channel.error.message;

  return (
    <TitleField
      scope={`frontline-channel.${contentId}.name`}
      value={channel.data.name}
      canEdit={channel.data.canManage}
      onSave={(name) => edit(channel.data, { name })}
    />
  );
};

/** Under the name: how many work the channel. */
export const ChannelSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { data: channel } = useChannel(contentId);

  if (!channel) return null;

  return (
    <Badge variant="secondary">
      {t('member-count', {
        defaultValue: '{{count}} members',
        defaultValue_one: '{{count}} member',
        count: channel.memberIds.length,
      })}
    </Badge>
  );
};

/** Until the channel takes conversations in, the step its admins are missing. */
export const ChannelSummary = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { data: channel } = useChannel(contentId);
  const integrations = useIntegrationCount(contentId);
  const panel = useRecordPanel();

  if (!channel?.canManage || integrations !== 0) return null;

  return (
    <RecordNextStep
      text={t('no-channel-integrations', 'No conversations come into this channel yet.')}
    >
      {panel && (
        <Button size="lg" onClick={() => panel.setTab('integrations')}>
          {t('add-integration', 'Add integration')}
        </Button>
      )}
    </RecordNextStep>
  );
};

/** The header's menu, for the channel's admins: delete it. */
export const ChannelActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const channel = useChannel(contentId);
  const { deleteChannels } = useDeleteChannels();

  if (!channel.data?.canManage) return null;

  return (
    <ActionsMenu
      trigger={
        <Button variant="ghost" size="icon" aria-label={t('channel-menu', 'Channel actions')}>
          <IconDots />
        </Button>
      }
      actions={[
        {
          value: 'delete',
          icon: <IconTrash />,
          label: t('delete', 'Delete'),
          onSelect: () => void deleteChannels([contentId]),
        },
      ]}
    />
  );
};

/** Where the channel's work lands: its conversations and the tickets of its first pipeline. */
const ChannelWork = ({ channel }: { channel: Channel }) => {
  const { t } = useTranslation('frontline');
  const pipeline = useChoices().pipelines.find((one) => one.channelId === channel.id);

  return (
    <PanelSection title={t('channel-work', 'Work')}>
      <PanelField icon={IconInbox} label={t('conversations', 'Conversations')} cell={false}>
        <PageLink
          to={channelPath(channel.id, 'inbox')}
          label={t('open-in-inbox', 'Open in inbox')}
        />
      </PanelField>
      {pipeline ? (
        <PanelField icon={IconTicket} label={t('tickets', 'Tickets')} cell={false}>
          <PageLink
            to={channelTicketsPath(pipeline.channelId, pipeline.id)}
            label={t('open-tickets', 'Open tickets')}
            count={pipeline.name}
          />
        </PanelField>
      ) : (
        <InfoRow icon={IconTicket} label={t('tickets', 'Tickets')}>
          <span className="text-muted-foreground">
            {t('no-pipeline-short', 'No ticket pipeline yet')}
          </span>
        </InfoRow>
      )}
    </PanelSection>
  );
};

/** The channel's own fields, edited in place by its admins and read only for its other members. */
const ChannelFields = ({ channel }: { channel: Channel }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditChannel();

  return (
    <PanelSection title={t('general', 'General')}>
      <ReadOnly when={!channel.canManage}>
        <PanelField
          icon={IconAlignLeft}
          label={t('description', 'Description')}
          empty={!channel.description}
        >
          <TextField
            scope={`frontline-channel.${channel.id}.description`}
            value={channel.description}
            placeholder={t('add-description', 'Add a description')}
            onSave={(description) => edit(channel, { description: description.trim() })}
          />
        </PanelField>
        <PanelField icon={IconIcons} label={t('icon', 'Icon')} cell={false}>
          <IconPicker
            aria-label={t('icon', 'Icon')}
            value={channel.icon ?? CHANNEL_ICON}
            onValueChange={(icon) => edit(channel, { icon })}
            className="w-min"
          />
        </PanelField>
      </ReadOnly>
    </PanelSection>
  );
};

/**
 * The Detail tab: where the channel's work lands, then its fields. Its integrations, pipelines,
 * members and templates are the panel's other tabs.
 */
export const ChannelDetail = ({ contentId }: TRecordSlotProps) => {
  const channel = useChannel(contentId);

  if (channel.isPending) return <Spinner area="lg" />;

  if (channel.isError) return <PanelError>{channel.error.message}</PanelError>;

  return (
    <>
      <ChannelWork channel={channel.data} />
      <ChannelFields channel={channel.data} />
      <RecordMeta createdBy={channel.data.createdBy} createdAt={channel.data.createdAt} />
    </>
  );
};

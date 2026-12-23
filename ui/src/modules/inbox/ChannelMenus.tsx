import {
  IconCirclePlus,
  IconDots,
  IconForms,
  IconGitBranch,
  IconMessageReply,
  IconPlugConnected,
  IconPlus,
  IconSettings,
  IconUser,
  IconUsers,
} from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Button, DropdownMenu, Sidebar, useOpenRecord, usePermissionCheck } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { CHANNELS_PATH } from '@/channels/useChannels.ts';
import { orpc } from '~/orpc.ts';
import { CHANNEL_TYPE } from '~/plugin.ts';
import { channelSettingsPath } from '~/shared/channelScope.ts';
import { useChange } from '~/shared/hooks.ts';
import { useCan } from '~/shared/permissions.ts';
import { MemberAvatars } from '~/shared/Person.tsx';
import type { InboxChannel } from '~/shared/inboxes.ts';

/** A channel's menu in the sidebar: its settings, and each of their sections straight away. */
export const ChannelActions = ({ channel }: { channel: InboxChannel }) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const canViewMembers = usePermissionCheck().hasActionPermission('team.view');

  const sections = [
    { section: undefined, label: t('channel-settings', 'Channel settings'), icon: IconSettings },
    { section: 'integrations', label: t('integrations', 'Integrations'), icon: IconPlugConnected },
    { section: 'pipelines', label: t('pipelines', 'Pipelines'), icon: IconGitBranch },
    { section: 'members', label: t('members', 'Members'), icon: IconUsers },
    { section: 'templates', label: t('templates', 'Templates'), icon: IconMessageReply },
    { section: 'forms', label: t('forms', 'Forms'), icon: IconForms },
  ];

  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="size-5 shrink-0 group-focus-within/channel:opacity-100 group-hover/channel:opacity-100 data-popup-open:opacity-100 pointer-fine:opacity-0 @max-[11rem]:size-3"
            aria-label={t('channel-actions-of', '{{name}} actions', { name: channel.name })}
          />
        }
      >
        <IconDots />
      </DropdownMenu.Trigger>
      <DropdownMenu.Content side="right" align="start" className="w-56">
        {sections
          .filter(({ section }) => section !== 'members' || canViewMembers)
          .map(({ section, label, icon: Icon }) => (
            <DropdownMenu.Item
              key={label}
              onClick={() => void navigate(channelSettingsPath(channel.id, section))}
            >
              <Icon />
              {label}
              {section === 'members' && !channel.personal && channel.memberIds.length > 0 && (
                <MemberAvatars ids={channel.memberIds} compact />
              )}
            </DropdownMenu.Item>
          ))}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
};

/**
 * The Channels group's menu: a new channel, the member's own inbox when they have none yet, and
 * the list of every channel to manage them.
 */
export const ChannelsMenu = ({ hasPersonal }: { hasPersonal: boolean }) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const { openNew } = useOpenRecord();
  const can = useCan();

  const personal = useMutation(
    orpc.channels.personal.mutationOptions(
      useChange(orpc.conversations.counts.key(), orpc.channels.key()),
    ),
  );

  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        render={
          <Sidebar.GroupAction
            aria-label={t('channel-menu', 'Channel actions')}
            title={t('channel-menu', 'Channel actions')}
          />
        }
      >
        <IconPlus />
      </DropdownMenu.Trigger>
      <DropdownMenu.Content side="right" align="start" className="w-56">
        {can('channelManage') && (
          <DropdownMenu.Item onClick={() => openNew(CHANNEL_TYPE)}>
            <IconCirclePlus />
            {t('new-channel', 'New channel')}
          </DropdownMenu.Item>
        )}
        {!hasPersonal && (
          <DropdownMenu.Item
            disabled={personal.isPending}
            onClick={() =>
              personal.mutate(undefined, {
                onSuccess: (channel) => void navigate(channelSettingsPath(channel.id)),
              })
            }
          >
            <IconUser />
            {t('create-my-inbox', 'Create my inbox')}
          </DropdownMenu.Item>
        )}
        <DropdownMenu.Item onClick={() => void navigate(CHANNELS_PATH)}>
          <IconSettings />
          {t('manage-channels', 'Manage channels')}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu>
  );
};

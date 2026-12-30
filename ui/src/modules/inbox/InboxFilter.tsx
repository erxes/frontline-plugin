import { memberQueries } from '@erxes/core-contract/client';
import { CONVERSATION_TYPE } from '~/plugin.ts';
import {
  IconAt,
  IconCalendarCheck,
  IconCalendarPlus,
  IconCalendarUp,
  IconEye,
  IconHash,
  IconMessageQuestion,
  IconPlug,
  IconProgressCheck,
  IconRobot,
  IconTag,
  IconUser,
  IconUserShare,
  IconUsers,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { ListFilter, type TListFilterField, ViewBar } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { inboxKindsOf, useKindNames } from '~/shared/kinds.tsx';
import {
  type Conversation,
  conversationTags,
  useConversationCount,
  useIntegrations,
} from './queries.ts';
import { orpc } from '~/orpc.ts';
import { useChannelField } from '~/shared/channelField.ts';
import { FRESH_MS } from '~/shared/reference.ts';

/** The Discord channels the inbox has conversations from, each with its threads. */
const useRoomField = (): TListFilterField[] => {
  const { t } = useTranslation('frontline');

  const rooms = useQuery(orpc.conversations.rooms.queryOptions({ staleTime: FRESH_MS })).data ?? [];

  if (rooms.length === 0) return [];

  return [
    {
      path: 'subject.roomId',
      label: t('discord-channel', 'Discord channel'),
      type: 'select',
      icon: IconHash,
      options: rooms.map(({ externalId, name, serverName }) => ({
        value: externalId,
        label: `#${name} · ${serverName}`,
      })),
    },
  ];
};

/** What each status reads as. */
export const useStatusNames = (): Record<Conversation['status'], string> => {
  const { t } = useTranslation('frontline');

  return {
    new: t('status-new', 'New'),
    open: t('status-open', 'Open'),
    resolved: t('status-resolved', 'Resolved'),
  };
};

/** The dates a conversation carries. */
const useDateFields = (): TListFilterField[] => {
  const { t } = useTranslation('frontline');

  return [
    {
      path: 'subject.createdAt',
      label: t('created-at', 'Created at'),
      type: 'date',
      icon: IconCalendarPlus,
    },
    {
      path: 'subject.lastMessageAt',
      label: t('last-message-at', 'Last message'),
      type: 'date',
      icon: IconCalendarUp,
    },
    {
      path: 'subject.resolvedAt',
      label: t('resolved-at', 'Resolved at'),
      type: 'date',
      icon: IconCalendarCheck,
    },
  ];
};

/** What a conversation is or isn't: read, awaiting a reply, answered by the bot, handed off. */
const useYesNoFields = (): TListFilterField[] => {
  const { t } = useTranslation('frontline');

  return [
    { path: 'subject.isRead', label: t('read', 'Read'), type: 'boolean', icon: IconEye },
    {
      path: 'subject.customerRespondedLast',
      label: t('awaiting-reply', 'Awaiting reply'),
      type: 'boolean',
      icon: IconMessageQuestion,
    },
    {
      path: 'subject.botReplied',
      label: t('automation-responded', 'Automation responded'),
      type: 'boolean',
      icon: IconRobot,
    },
    {
      path: 'subject.handedOff',
      label: t('handed-off', 'Handed off to a person'),
      type: 'boolean',
      icon: IconUserShare,
    },
  ];
};

/**
 * Every field the inbox narrows by, as the old inbox's filters had them: channel, Discord channel,
 * integration, status, assignee, participant, tags, unread, awaiting reply and automation state, and its dates. The API applies
 * them (`api/src/modules/inbox/conversations.ts`).
 */
export const useInboxFields = (): TListFilterField[] => {
  const { t } = useTranslation('frontline');
  const channelField = useChannelField();
  const roomField = useRoomField();
  // Archived integrations leave the pickers, as the old inbox's did.
  const integrations = (useIntegrations().data ?? []).filter(({ isActive }) => isActive);
  const statuses = useStatusNames();
  const kinds = useKindNames();
  const availableKinds = new Set(integrations.flatMap(({ kind }) => inboxKindsOf(kind)));

  return [
    {
      path: 'subject.status',
      label: t('status', 'Status'),
      type: 'select',
      icon: IconProgressCheck,
      options: Object.entries(statuses).map(([value, label]) => ({ value, label })),
    },
    ...channelField,
    ...roomField,
    {
      path: 'subject.integrationId',
      label: t('integration', 'Integration'),
      type: 'select',
      icon: IconPlug,
      options: integrations.map((integration) => ({
        value: integration.id,
        label: integration.name,
      })),
    },
    {
      path: 'subject.kind',
      label: t('integration-kind', 'Integration kind'),
      type: 'select',
      icon: IconPlug,
      options: [...availableKinds].map((kind) => ({
        value: kind,
        label: kinds[kind] ?? kind,
      })),
    },
    {
      path: 'subject.assigneeId',
      label: t('assignee', 'Assignee'),
      type: 'member',
      icon: IconUser,
    },
    {
      path: 'subject.participantIds',
      label: t('participant', 'Participant'),
      type: 'member',
      icon: IconUsers,
    },
    {
      path: 'subject.mentionedUserIds',
      label: t('mentioned', 'Mentioned'),
      type: 'member',
      icon: IconAt,
    },
    { path: 'subject.tagIds', label: t('tags', 'Tags'), type: 'tags', icon: IconTag },
    ...useYesNoFields(),
    ...useDateFields(),
  ];
};

export const InboxFilter = ({ id }: { id: string }) => {
  const { t } = useTranslation('frontline');

  return (
    <ViewBar recordType={CONVERSATION_TYPE} allLabel={t('all-conversations', 'All conversations')}>
      <ListFilter
        recordType={CONVERSATION_TYPE}
        id={id}
        fields={useInboxFields()}
        members={memberQueries}
        tags={conversationTags}
        totalCount={useConversationCount()}
      />
    </ViewBar>
  );
};

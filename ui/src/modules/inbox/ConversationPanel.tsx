import {
  IconArrowBackUp,
  IconCalendarPlus,
  IconCalendarUp,
  IconCalendarCheck,
  IconCheck,
  IconCircleDot,
  IconCircles,
  IconDots,
  IconMail,
  IconMessage,
  IconPhone,
  IconUser,
  IconUsers,
} from '@tabler/icons-react';
import { contactQueries } from '@erxes/core-contract/client';
import { useQuery } from '@tanstack/react-query';
import { Button, PanelSection, Skeleton, type TRecordSlotProps, useFormat } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { conversationPath } from '~/plugin.ts';
import { ContactChip, MemberChip, MemberAvatar, PersonLine } from '~/shared/Person.tsx';
import { channelsQuery } from '~/shared/reference.ts';
import { useCan } from '~/shared/permissions.ts';
import { InfoRow, PageLink, PanelSkeleton } from '~/shared/Panel.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import { SourceMark, kindIconOf, useSourceName } from '~/shared/kinds.tsx';
import { ConversationAdsSection } from './ConversationAds.tsx';
import { ConversationCallSection } from './ConversationCall.tsx';
import { useConversationCustomer } from './ConversationIdentity.tsx';
import { VisitorPresence } from './ConversationPresence.tsx';
import { LinkedTickets } from './ConversationTickets.tsx';
import { useStatusNames } from './InboxFilter.tsx';
import { TakenContact } from './TakenContact.tsx';
import { TrackedValuesSection } from './TrackedValues.tsx';
import { type Conversation, useConversation, useConversationSignal } from './queries.ts';
import { useSetStatus } from './changes.ts';

/**
 * Who the customer is: their chip, which opens them in core's side panel, how to reach them and,
 * for a messenger visitor, whether they are online.
 */
const Customer = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const { customerId } = conversation;

  const { data: customer, isPending } = useQuery({
    ...contactQueries.customer(customerId),
    throwOnError: false,
  });

  const visitor = t('visitor', 'Visitor');

  return (
    <PanelSection title={t('customer', 'Customer')} icon={IconUser}>
      {isPending ? (
        <Skeleton className="h-6 w-24" />
      ) : customer ? (
        <ContactChip contentId={customerId} placeholder={visitor} />
      ) : (
        <PersonLine name={visitor} />
      )}
      <VisitorPresence conversation={conversation} className="flex-wrap px-2" />
      {customer?.primaryEmail && (
        <InfoRow icon={IconMail} label={t('email', 'Email')}>
          <span className="truncate">{customer.primaryEmail}</span>
        </InfoRow>
      )}
      {customer?.primaryPhone && (
        <InfoRow icon={IconPhone} label={t('phone', 'Phone')}>
          {customer.primaryPhone}
        </InfoRow>
      )}
      <TakenContact conversation={conversation} lead={customer} />
    </PanelSection>
  );
};

/** The panel header's title: the customer the conversation is with, and its provider. */
export const ConversationTitle = ({ contentId }: TRecordSlotProps) => {
  const conversation = useConversation(contentId);
  const { name } = useConversationCustomer(conversation.data);

  if (conversation.isPending) return <Skeleton className="h-4 w-32" />;

  return (
    <span className="flex min-w-0 items-center gap-2">
      {conversation.data && <SourceMark kind={conversation.data.kind} />}
      <span className="truncate">{conversation.error?.message ?? name}</span>
    </span>
  );
};

/** The header's menu: resolve the conversation, or open it again. */
export const ConversationActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const conversation = useConversation(contentId).data;
  const setStatus = useSetStatus();

  if (!conversation) return null;

  const resolved = conversation.status === 'resolved';

  return (
    <ActionsMenu
      trigger={
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('conversation-menu', 'Conversation actions')}
        >
          <IconDots />
        </Button>
      }
      actions={[
        {
          value: 'status',
          icon: resolved ? <IconArrowBackUp /> : <IconCheck />,
          label: resolved ? t('reopen', 'Reopen') : t('resolve', 'Resolve'),
          onSelect: () =>
            setStatus.mutate({ ids: [conversation.id], status: resolved ? 'open' : 'resolved' }),
        },
      ]}
    />
  );
};

/** The channel roster and the people who actually wrote in the conversation are separate. */
const Team = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const channels = useQuery({ ...channelsQuery, enabled: useCan()('channelView') });

  const ids =
    channels.data?.channels.find((channel) => channel.id === conversation.channelId)?.memberIds ??
    [];

  const source = useSourceName(conversation.kind);

  return (
    <>
      <InfoRow icon={kindIconOf(conversation.kind)} label={t('source', 'Source')}>
        <span className="break-words">
          {source} · {conversation.integrationName}
        </span>
      </InfoRow>
      {conversation.channelName && (
        <InfoRow icon={IconCircles} label={t('channel', 'Channel')}>
          <span className="break-words">{conversation.channelName}</span>
        </InfoRow>
      )}
      {ids.length > 0 && (
        <InfoRow icon={IconUsers} label={t('members', 'Members')}>
          <span className="flex -space-x-1">
            {ids.slice(0, 4).map((id) => (
              <MemberAvatar key={id} id={id} size="lg" label={(name) => name} />
            ))}
          </span>
          {ids.length > 4 && <span>+{ids.length - 4}</span>}
        </InfoRow>
      )}
      <InfoRow icon={IconUser} label={t('assignee', 'Assignee')}>
        {conversation.assigneeId ? (
          <MemberChip id={conversation.assigneeId} />
        ) : (
          t('unassigned', 'Unassigned')
        )}
      </InfoRow>
    </>
  );
};

/** Details stay useful for an anonymous visitor even if core has no contact to open. */
export const ConversationDetail = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const { data: conversation, error } = useConversation(contentId);

  useConversationSignal(contentId);
  const statuses = useStatusNames();

  if (error) return <p className="p-4 text-sm text-destructive-text">{error.message}</p>;

  if (!conversation) return <PanelSkeleton rows={5} />;

  return (
    <>
      <Customer conversation={conversation} />
      <TrackedValuesSection conversation={conversation} />
      <PanelSection title={t('conversation', 'Conversation')} icon={IconMessage}>
        <Team conversation={conversation} />
        <InfoRow icon={IconCircleDot} label={t('status', 'Status')}>
          {statuses[conversation.status]}
        </InfoRow>
        <InfoRow icon={IconCalendarPlus} label={t('created-at', 'Created at')}>
          {format.dateTime(conversation.createdAt)}
        </InfoRow>
        <InfoRow icon={IconCalendarUp} label={t('last-message-at', 'Last message')}>
          {format.dateTime(conversation.lastMessageAt)}
        </InfoRow>
        {conversation.resolvedAt && (
          <InfoRow icon={IconCalendarCheck} label={t('resolved-at', 'Resolved at')}>
            {format.dateTime(conversation.resolvedAt)}
          </InfoRow>
        )}
        <PageLink
          to={conversationPath(conversation.id)}
          label={t('open-in-inbox', 'Open in the inbox')}
          count={conversation.messageCount}
        />
      </PanelSection>
      <ConversationAdsSection conversation={conversation} />
      <ConversationCallSection conversation={conversation} />
      <LinkedTickets conversationId={conversation.id} />
    </>
  );
};

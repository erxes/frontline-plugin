import {
  IconArrowBackUp,
  IconCalendarUp,
  IconCalendarCheck,
  IconCheck,
  IconDots,
  IconMail,
  IconPhone,
  IconUser,
  IconUsers,
} from '@tabler/icons-react';
import { contactQueries } from '@erxes/core-contract/client';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  PanelSection,
  Skeleton,
  type TRecordSlotProps,
  useFormat,
  Badge,
  RecordLink,
  RecordNextStep,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { conversationPath, INTEGRATION_TYPE } from '~/plugin.ts';
import { ContactChip, MemberChip, MemberAvatar } from '~/shared/Person.tsx';
import { ChannelLink } from '~/shared/ChannelSelect.tsx';
import { channelsQuery } from '~/shared/reference.ts';
import { useCan } from '~/shared/permissions.ts';
import { InfoRow, PageLink, PanelSkeleton, PanelError, RecordMeta } from '~/shared/Panel.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import { SourceMark, kindIconOf, useSourceName } from '~/shared/kinds.tsx';
import { ConversationCallSection } from './ConversationCall.tsx';
import { useConversationCustomer } from './ConversationIdentity.tsx';
import { VisitorPresence } from './ConversationPresence.tsx';
import { LinkedTickets } from './LinkedTickets.tsx';
import { useReplyWait } from './ReplyDue.tsx';
import { useStatusNames } from './InboxFilter.tsx';
import { TakenContact } from './TakenContact.tsx';
import { TrackedValuesSection } from './TrackedValues.tsx';
import { type Conversation, useConversation, useConversationSignal } from './queries.ts';
import { useSetStatus } from './changes.ts';
import { Link } from 'react-router-dom';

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
    <PanelSection title={t('customer', 'Customer')}>
      {isPending ? (
        <Skeleton className="h-7 w-28" />
      ) : (
        <div className="flex min-h-9 items-center">
          <ContactChip contentId={customerId} placeholder={visitor} />
        </div>
      )}
      <VisitorPresence conversation={conversation} className="flex-wrap" />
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

/** The panel header's title: the customer the conversation is with. */
export const ConversationTitle = ({ contentId }: TRecordSlotProps) => {
  const conversation = useConversation(contentId);
  const { name } = useConversationCustomer(conversation.data);

  if (conversation.isPending) return <Skeleton className="h-5 w-32" />;

  return conversation.error?.message ?? name;
};

const STATUS_BADGES = { new: 'info', open: 'secondary', resolved: 'success' } as const;

/** Under the title: where they wrote from, whether it is resolved, and the channel. */
export const ConversationSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { data: conversation } = useConversation(contentId);
  const statuses = useStatusNames();

  if (!conversation) return null;

  return (
    <>
      <ConversationSource conversation={conversation} />
      <Badge variant={STATUS_BADGES[conversation.status]}>{statuses[conversation.status]}</Badge>
      <ChannelLink id={conversation.channelId} name={conversation.channelName} />
    </>
  );
};

const ConversationSource = ({ conversation }: { conversation: Conversation }) => (
  <SourceMark kind={conversation.kind} label={useSourceName(conversation.kind)} />
);

const Waiting = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const wait = useReplyWait(conversation);

  if (!wait) return null;

  return (
    <RecordNextStep text={wait.text} tone={wait.tone}>
      <Button size="lg" render={<Link to={conversationPath(conversation.id)} />}>
        {t('open-in-inbox', 'Open in inbox')}
      </Button>
    </RecordNextStep>
  );
};

/** How long the customer waits for a reply, and the way to it; nothing while nobody waits. */
export const ConversationSummary = ({ contentId }: TRecordSlotProps) => {
  const { data: conversation } = useConversation(contentId);

  return conversation ? <Waiting conversation={conversation} /> : null;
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

/** Where it came in and who has it. The channel's members and its assignee are separate. */
const Team = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const channels = useQuery({ ...channelsQuery, enabled: useCan()('channelView') });

  const ids =
    channels.data?.channels.find((channel) => channel.id === conversation.channelId)?.memberIds ??
    [];

  return (
    <>
      <InfoRow icon={kindIconOf(conversation.kind)} label={t('integration', 'Integration')}>
        <RecordLink
          record={{ contentType: INTEGRATION_TYPE, contentId: conversation.integrationId }}
        >
          <span className="block truncate">{conversation.integrationName}</span>
        </RecordLink>
      </InfoRow>
      <InfoRow icon={IconUser} label={t('assignee', 'Assignee')}>
        {conversation.assigneeId ? (
          <MemberChip id={conversation.assigneeId} />
        ) : (
          t('unassigned', 'Unassigned')
        )}
      </InfoRow>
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
    </>
  );
};

/** Details stay useful for an anonymous visitor even if core has no contact to open. */
export const ConversationDetail = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const { data: conversation, error } = useConversation(contentId);

  useConversationSignal(contentId);

  if (error) return <PanelError>{error.message}</PanelError>;

  if (!conversation) return <PanelSkeleton rows={5} />;

  return (
    <>
      <Customer conversation={conversation} />
      <LinkedTickets conversationId={conversation.id} />
      <ConversationCallSection conversation={conversation} />
      <PanelSection title={t('conversation', 'Conversation')}>
        <Team conversation={conversation} />
        <PageLink
          to={conversationPath(conversation.id)}
          label={t('open-in-inbox', 'Open in inbox')}
          count={conversation.messageCount}
        />
      </PanelSection>
      <TrackedValuesSection conversation={conversation} />
      <RecordMeta createdAt={conversation.createdAt}>
        <InfoRow icon={IconCalendarUp} label={t('last-message-at', 'Last message')}>
          {format.dateTime(conversation.lastMessageAt)}
        </InfoRow>
        {conversation.resolvedAt && (
          <InfoRow icon={IconCalendarCheck} label={t('resolved-at', 'Resolved at')}>
            {format.dateTime(conversation.resolvedAt)}
          </InfoRow>
        )}
      </RecordMeta>
    </>
  );
};

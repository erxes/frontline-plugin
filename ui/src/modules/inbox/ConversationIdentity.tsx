import { IconCheck } from '@tabler/icons-react';
import { Badge, type CustomerContact, customerTitle, Skeleton, useOpenRecord } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { sourceTint, SourceMark, useSourceName } from '~/shared/kinds.tsx';
import { PersonAvatar, useCustomer } from '~/shared/Person.tsx';
import { isCommentThread } from './composerDraft.ts';
import { VisitorPresence, VisitorTyping } from './ConversationPresence.tsx';
import { type Conversation, useVisitor } from './queries.ts';

/**
 * The customer's avatar, with a green dot while the messenger sees them online, as chat apps
 * mark who is there.
 */
const OnlineAvatar = ({
  conversation,
  name,
  src,
}: {
  conversation: Conversation;
  name: string;
  src?: string | null;
}) => {
  const { t } = useTranslation('frontline');
  const online = useVisitor(conversation)?.isOnline;

  return (
    <span className="relative flex-none">
      <PersonAvatar
        name={name}
        src={src}
        size="lg"
        className="size-9"
        fallbackClassName={sourceTint(conversation.kind)}
      />
      {online && (
        <span className="absolute right-0 bottom-0 size-2.5 rounded-full bg-success ring-2 ring-background">
          <span className="sr-only">{t('online', 'Online')}</span>
        </span>
      )}
    </span>
  );
};

/**
 * Beside the name, a resolved conversation says so. Who answers it shows on the header's bot
 * button, and an open conversation needs no word.
 */
const ConversationState = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');

  return conversation.status === 'resolved' ? (
    <Badge variant="success" size="sm">
      <IconCheck />
      {t('resolved', 'Resolved')}
    </Badge>
  ) : null;
};

/**
 * Who the conversation is with and where it came from, on two lines: the customer's avatar and
 * name, which opens them in core's side panel, and under it the integration's mark, the channel
 * and the integration, then "Typing…" while the visitor writes. A visitor core has no record of
 * reads "Visitor", as in the list. A Discord channel, where many people write, shows its own name
 * instead. Conversation details are available to all.
 */
export const ConversationIdentity = ({ conversation }: { conversation: Conversation }) => {
  const { open } = useOpenRecord();
  const customer = useConversationCustomer(conversation);

  const source = useSource(conversation);

  const name = source.room ? (
    <span title={source.room} className="min-w-0 truncate text-sm font-semibold">
      {source.room}
    </span>
  ) : customer.isPending ? (
    <Skeleton className="h-4 w-32" />
  ) : customer.found ? (
    <button
      type="button"
      data-panel-inline=""
      title={customer.name}
      onClick={() => open({ contentType: 'core:customer', contentId: conversation.customerId })}
      className="min-w-0 truncate rounded-sm text-left text-sm font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {customer.name}
    </button>
  ) : (
    <span className="min-w-0 truncate text-sm font-semibold">{customer.name}</span>
  );

  return (
    <span className="flex min-w-0 items-center gap-3">
      <OnlineAvatar conversation={conversation} name={customer.name} src={customer.avatarUrl} />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex min-w-0 items-center gap-1.5">
          {name}
          <ConversationState conversation={conversation} />
        </span>
        <span
          title={source.full}
          className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground"
        >
          <SourceMark kind={conversation.kind} label={source.label} />
          <span className="truncate">{source.context}</span>
          <VisitorTyping conversation={conversation} />
          <VisitorPresence
            compact
            conversation={conversation}
            className="hidden shrink-0 @xl:flex"
          />
        </span>
      </span>
    </span>
  );
};

/** The first name the API gives a visitor's lead before they say who they are. */
export const LEAD_NAME = 'Visitor';

/**
 * The customer's name, else their email or phone, else what the visitor typed that another
 * customer has, else "Visitor". A lead's placeholder name, and the Meta actor ID older leads
 * took as a first name, are no names.
 */
export const useConversationName = (conversation?: Conversation, customer?: CustomerContact) => {
  const { t } = useTranslation('frontline');
  const fallback = conversation?.takenEmail ?? conversation?.takenPhone ?? t('visitor', 'Visitor');

  if (!customer) return fallback;

  const firstName = customer.firstName?.trim();
  const actor = conversation?.externalId?.split(':').at(-1);
  const meta = ['facebook', 'facebook-post', 'instagram'].includes(conversation?.kind ?? '');

  const placeholder =
    firstName === LEAD_NAME || (meta && (firstName === actor || /^\d{16,}$/.test(firstName ?? '')));

  return (
    customerTitle({ ...customer, firstName: placeholder ? null : firstName || null }) || fallback
  );
};

export const useConversationCustomer = (conversation?: Conversation) => {
  const contact = useCustomer(conversation?.customerId);

  return { ...contact, name: useConversationName(conversation, contact.customer) };
};

/** The Discord channel the conversation is, a thread after the channel it hangs under. */
const roomOf = ({ roomName, parentRoomName }: Conversation) =>
  roomName === null
    ? null
    : parentRoomName === null
      ? `#${roomName}`
      : `#${parentRoomName} › ${roomName}`;

export const useSource = (conversation: Conversation) => {
  const { t } = useTranslation('frontline');
  const { kind, channelName, integrationName } = conversation;
  const name = useSourceName(kind);
  const room = roomOf(conversation);

  const label =
    kind === 'instagram' && isCommentThread(conversation)
      ? t('instagram-comment', 'Instagram comment')
      : name;

  const short =
    kind === 'facebook'
      ? t('fb-dm', 'FB DM')
      : kind === 'facebook-post'
        ? t('fb-comment', 'FB comment')
        : kind === 'instagram' && isCommentThread(conversation)
          ? t('ig-comment', 'IG comment')
          : label;

  const accounts = [
    ...new Set(
      [integrationName.trim(), channelName.trim()].filter((value) => value && value !== label),
    ),
  ];

  return {
    label,
    short,
    room,
    account: room ?? accounts[0],
    context: accounts.join(' · '),
    full: [label, ...(room ? [room] : []), ...accounts].join(' · '),
  };
};

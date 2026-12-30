import { IconAlarm, IconClockExclamation, IconCircleCheck } from '@tabler/icons-react';
import { Badge, cn, RelativeDateDisplay } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useMinute } from '~/shared/hooks.ts';
import { useSpanText } from '~/shared/spanText.ts';
import { isChat } from '~/shared/kinds.tsx';
import type { Conversation } from './queries.ts';

/** Five minutes without a public message marks an idle chat. A reply target runs independently. */
const WAIT_MS = 5 * 60_000;

export const isIdle = (conversation: Conversation, now: number) =>
  conversation.status !== 'resolved' &&
  isChat(conversation.kind) &&
  now - conversation.lastMessageAt.getTime() >= WAIT_MS;

/**
 * Where the customer's wait for a reply stands: past the channel's target, near it (the channel
 * warned), or, in a chat with no target, five minutes or more; null when nobody waits.
 */
const replyStateOf = (conversation: Conversation, now: number) => {
  const { waitingSince, replyDueAt, replyWarnedAt } = conversation;

  if (!waitingSince || conversation.status === 'resolved') return null;

  if (replyDueAt) {
    if (now >= replyDueAt.getTime()) return 'overdue';

    return replyWarnedAt ? 'soon' : null;
  }

  return isChat(conversation.kind) && now - waitingSince.getTime() >= WAIT_MS ? 'waiting' : null;
};

type ReplyState = NonNullable<ReturnType<typeof replyStateOf>>;

/** What each state says, read out in the list and shown on hover. */
const useReplyStateText = () => {
  const { t } = useTranslation('frontline');
  const span = useSpanText();

  return (state: ReplyState, conversation: Conversation, now: number) => {
    const due = conversation.replyDueAt?.getTime() ?? now;
    const waited = (now - (conversation.waitingSince?.getTime() ?? now)) / 1000;

    if (state === 'overdue')
      return t('reply-overdue-by', 'Reply overdue by {{span}}', {
        span: span((now - due) / 1000),
      });

    if (state === 'soon')
      return t('reply-due-in', 'Reply due in {{span}}', { span: span((due - now) / 1000) });

    return t('waiting-for', 'Waiting {{span}} for an answer', { span: span(waited) });
  };
};

/** The state's icon in a row: red past the target, amber near it or after a long wait. */
const ReplyStateIcon = ({ state, label }: { state: ReplyState; label: string }) => (
  <span
    title={label}
    className={cn(
      'flex shrink-0 self-center',
      state === 'overdue' ? 'text-destructive' : 'text-warning-text',
    )}
  >
    {state === 'overdue' ? (
      <IconAlarm aria-hidden className="size-3.5" />
    ) : (
      <IconClockExclamation aria-hidden className="size-3.5" />
    )}
    <span className="sr-only">{label}</span>
  </span>
);

/** Idle measures silence from either side. The reply clock measures only the customer's wait. */
export const RowTitle = ({
  conversation,
  name,
  now,
}: {
  conversation: Conversation;
  name: string;
  now: number;
}) => {
  const { t } = useTranslation('frontline');
  const unread = !conversation.isRead;
  const state = replyStateOf(conversation, now);
  const stateText = useReplyStateText();

  return (
    <span className="flex min-w-0 items-baseline gap-1.5 @max-[15rem]:flex-wrap">
      <span
        className={cn(
          'min-w-0 flex-1 truncate text-sm @max-[15rem]:basis-full',
          unread ? 'font-semibold text-foreground' : 'font-medium text-foreground/80',
        )}
      >
        {name}
      </span>
      {conversation.status === 'resolved' && (
        <IconCircleCheck
          className="size-4 shrink-0 self-center text-success-text"
          aria-label={t('resolved', 'Resolved')}
        />
      )}
      {state && <ReplyStateIcon state={state} label={stateText(state, conversation, now)} />}
      <span
        className={cn(
          'shrink-0 text-xs tabular-nums @max-[15rem]:basis-full @max-[15rem]:whitespace-normal',
          state === 'overdue' && 'font-medium text-destructive-text',
          state && state !== 'overdue' && 'font-medium text-warning-text',
          !state && unread && 'font-medium text-primary-text',
          !state && !unread && 'text-muted-foreground',
        )}
      >
        <RelativeDateDisplay.Value value={conversation.lastMessageAt.toISOString()} />
      </span>
    </span>
  );
};

/** What the panel says of the customer's wait, and how urgent; null when nobody waits. */
export const useReplyWait = (conversation: Conversation) => {
  const now = useMinute(conversation.replyDueAt?.getTime());
  const text = useReplyStateText();
  const state = replyStateOf(conversation, now);

  if (!state) return null;

  return {
    text: text(state, conversation, now),
    tone: state === 'overdue' ? ('destructive' as const) : ('warning' as const),
  };
};

/** The open conversation's wait in its header: how long until the reply is due, or how late. */
export const ReplyDue = ({ conversation }: { conversation: Conversation }) => {
  const now = useMinute(conversation.replyDueAt?.getTime());
  const text = useReplyStateText();
  const { replyDueAt, waitingSince } = conversation;

  if (!waitingSince || !replyDueAt || conversation.status === 'resolved') return null;

  const state = replyStateOf(conversation, now);

  return (
    <Badge
      variant={state === 'overdue' ? 'destructive' : state === 'soon' ? 'warning' : 'secondary'}
      className="shrink-0"
    >
      {state === 'overdue' ? <IconAlarm /> : <IconClockExclamation />}
      {text(state ?? 'soon', conversation, now)}
    </Badge>
  );
};

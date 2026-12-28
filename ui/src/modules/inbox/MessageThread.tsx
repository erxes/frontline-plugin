import { IconArrowDown, IconMessageCircle } from '@tabler/icons-react';
import { Button, cn, Empty, ScrollArea, Skeleton, toIsoDay, useFormat } from 'erxes-ui';
import { Fragment, lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type CustomContainerComponentProps, Virtualizer } from 'virtua';
import { type Conversation, type Message, useMessages } from './queries.ts';
import { useIsSupport } from '~/shared/support.ts';
import { LoadPage } from '~/shared/List.tsx';
import { ReplyWindow } from './PrivateMessage.tsx';
import { takesNotesOnly } from '~/shared/kinds.tsx';
import { useConversationCustomer } from './ConversationIdentity.tsx';
import type { Sending, useSendMessage } from './changes.ts';
import { focusComposer } from './ComposerEditor.tsx';
import { isCommentThread, useQuote } from './composerDraft.ts';
import { CommentActions, CommentComposer } from './CommentComposer.tsx';
import { CallCard } from './ConversationCall.tsx';
import { type EmailComposeMode, EmailReplyCard } from './EmailReplyCard.tsx';
import { Bubble, continues, type QuoteLink, quoteText } from './MessageBubble.tsx';
import { SendingMessage } from './MessageContent.tsx';
import { PinnedBar } from './PinnedBar.tsx';
import { useJump, usePrepended, useReader } from './threadScroll.ts';

const FacebookPostPreview = lazy(() =>
  import('./FacebookPostPreview.tsx').then((module) => ({ default: module.FacebookPostPreview })),
);

/** The day a run of messages was sent: Today, Yesterday or its date. */
const DayDivider = ({ date }: { date: Date }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const day = toIsoDay(date);
  // The day the thread opened, read once, so the label holds still while it stays open.
  const [today] = useState(() => new Date());
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);

  const label =
    day === toIsoDay(today)
      ? t('today', 'Today')
      : day === toIsoDay(yesterday)
        ? t('yesterday', 'Yesterday')
        : format.date(date);

  // A label on the rule, not between two lines of text, so a day reads at a glance in a long thread.
  return (
    <div className="mt-5 mb-1 flex items-center gap-3">
      <hr className="flex-1" />
      <span className="rounded-full border bg-background px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
        {label}
      </span>
      <hr className="flex-1" />
    </div>
  );
};

/** Placeholders shaped like a short exchange while the messages load. */
export const ThreadSkeleton = () => (
  <div
    aria-hidden
    className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-4 px-4 py-6"
  >
    <span className="flex gap-2">
      <Skeleton radius="circle" className="size-8 shrink-0" />
      <Skeleton className="h-12 w-2/5" />
    </span>
    <Skeleton className="h-16 w-1/2 self-end" />
    <span className="flex gap-2">
      <Skeleton radius="circle" className="size-8 shrink-0" />
      <Skeleton className="h-10 w-1/3" />
    </span>
  </div>
);

/** The thread's list, named for screen readers, as wide as a message may be. */
const MessageList = ({ style, children, ref }: CustomContainerComponentProps) => {
  const { t } = useTranslation('frontline');

  return (
    <ol ref={ref} style={style} aria-label={t('messages', 'Messages')} className="w-full">
      {children}
    </ol>
  );
};

/**
 * Below the thread while the reader is up in its history: how many messages came since, or a way
 * back to the newest. It fades in, so it doesn't jump at a reader who scrolled up a line.
 */
const LatestButton = ({
  shown,
  unseen,
  onClick,
}: {
  shown: boolean;
  unseen: number;
  onClick: () => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    // As wide as the button, so the thread around it still takes clicks; hidden, it takes none.
    <div
      inert={!shown}
      className={cn(
        'absolute inset-x-0 bottom-4 mx-auto w-fit transition-opacity',
        !shown && 'opacity-0',
      )}
    >
      <Button variant="outline" size="sm" onClick={onClick}>
        <IconArrowDown />
        {unseen > 0
          ? t('new-messages', '{{count}} new messages', {
              count: unseen,
              defaultValue_one: '{{count}} new message',
            })
          : t('latest-messages', 'Latest messages')}
      </Button>
    </div>
  );
};

/**
 * Quotes in the thread: what each reply answers, from the messages loaded or else the API's copy
 * of its text, and Reply on each message, which puts it over the composer. A note, and a
 * conversation that takes notes only, take no reply.
 */
const useQuotes = (
  conversation: Conversation,
  messages: Message[],
  { jump, gone }: Pick<ReturnType<typeof useJump>, 'jump' | 'gone'>,
) => {
  const { t } = useTranslation('frontline');
  const quote = useQuote(conversation.id);
  const support = useIsSupport();

  const replies = !support && !takesNotesOnly(conversation.kind) && !isCommentThread(conversation);

  const textOf = (text: string) => text || t('a-file', 'A file');

  const quoteOf = (message: Message): QuoteLink | undefined => {
    const { replyToId, quotedContent } = message;

    if (!replyToId) return undefined;

    const loaded = messages.find((other) => other.id === replyToId);

    // The API found no quoted message, so there is none to load.
    if (!loaded && quotedContent === null)
      return { text: t('earlier-message', 'An earlier message'), onJump: gone };

    return {
      text: loaded?.deletedAt
        ? t('message-deleted', 'Message deleted')
        : textOf(loaded ? quoteText(loaded) : (quotedContent ?? '')),
      // It came before the reply, so it is among the messages loaded or before them.
      onJump: () => void jump({ id: replyToId, createdAt: new Date(0) }),
    };
  };

  const replyOf = (message: Message) =>
    replies && !message.internal
      ? () => {
          quote({ id: message.id, text: textOf(quoteText(message)) });
          focusComposer();
        }
      : undefined;

  return { quoteOf, replyOf };
};

/** One virtual row per message. */
const MessageRows = ({
  conversation,
  thread,
  customer,
  shift,
  rows,
  viewport,
  onScroll,
  onResize,
  marked,
  quoteOf,
  replyOf,
  sending,
  email,
}: {
  conversation: Conversation;
  thread: ReturnType<typeof useMessages>;
  customer: ReturnType<typeof useConversationCustomer>;
  shift: boolean;
  rows: ReturnType<typeof useReader>['rows'];
  viewport: ReturnType<typeof useReader>['viewport'];
  onScroll: ReturnType<typeof useReader>['onScroll'];
  onResize: ReturnType<typeof useReader>['onResize'];
  marked?: string;
  quoteOf: ReturnType<typeof useQuotes>['quoteOf'];
  replyOf: ReturnType<typeof useQuotes>['replyOf'];
  sending?: Sending;
  email: ReturnType<typeof useEmailCompose>;
}) => {
  const { messages } = thread;

  return (
    <div className="mx-auto w-full max-w-4xl px-4">
      <Virtualizer
        ref={rows}
        scrollRef={viewport}
        data={messages}
        shift={shift}
        as={MessageList}
        item="li"
        onScroll={onScroll}
        onResize={onResize}
      >
        {(message, index) => (
          <Fragment key={message.id}>
            {/* The thread's edges sit inside its first and last rows, so virtua's offsets count them. */}
            {/* Earlier messages load as the reader nears the top, and when the thread is too short to scroll. */}
            {index === 0 && <LoadPage paging={thread} />}
            {toIsoDay(message.createdAt) !==
              toIsoDay(messages[index - 1]?.createdAt ?? new Date(0)) && (
              <DayDivider date={message.createdAt} />
            )}
            <Bubble
              message={message}
              customer={customer}
              kind={conversation.kind}
              first={
                !continues(message, messages[index - 1]) ||
                (isCommentThread(conversation) && Boolean(message.externalId) && !message.internal)
              }
              marked={message.id === marked}
              quote={quoteOf(message)}
              onReply={replyOf(message)}
              onEmailAction={email.actionOf(message)}
              emailComposer={email.cardOf(message)}
              commentActions={isCommentThread(conversation) && <CommentActions message={message} />}
            />
            {index === messages.length - 1 && <div aria-hidden className="h-6" />}
          </Fragment>
        )}
      </Virtualizer>
      {sending && <SendingMessage sending={sending} />}
    </div>
  );
};

type ThreadProps = {
  conversation: Conversation;
  /** The pane's send mutation, shared with inline email reply cards. */
  send: ReturnType<typeof useSendMessage>;
  /** The member's message on its way, shown faded under the thread until it is saved. */
  sending?: Sending;
};

/** Tracks which email message (if any) currently has an inline Reply or Forward card open. */
const useEmailCompose = (conversation: Conversation, send: ReturnType<typeof useSendMessage>) => {
  const [active, setActive] = useState<{ messageId: string; mode: EmailComposeMode } | null>(null);

  const support = useIsSupport();

  const actionOf = (message: Message) =>
    !support && conversation.kind === 'mail' && !message.internal
      ? (mode: EmailComposeMode) => setActive({ messageId: message.id, mode })
      : undefined;

  const cardOf = (message: Message) =>
    active?.messageId === message.id ? (
      <EmailReplyCard
        key={`${message.id}:${active.mode}`}
        mode={active.mode}
        conversation={conversation}
        message={message}
        send={send}
        onClose={() => setActive(null)}
      />
    ) : undefined;

  return { actionOf, cardOf };
};

/**
 * The open conversation's messages, oldest at the top under a divider for each day, following
 * the newest as `useReader` says. Only the messages in view and a few around them render. It
 * suspends until the latest page is in.
 */
export const MessageThread = ({ conversation, send, sending }: ThreadProps) => {
  const { t } = useTranslation('frontline');
  const thread = useMessages(conversation.id);
  const { messages } = thread;
  const customer = useConversationCustomer(conversation);
  const email = useEmailCompose(conversation, send);
  const shift = usePrepended(messages);
  const jumps = useJump(thread);
  const { marked, markedAt, jump } = jumps;
  const { quoteOf, replyOf } = useQuotes(conversation, messages, jumps);

  const facebookPost = conversation.kind === 'facebook-post';

  const { rows, viewport, onScroll, onResize, atEnd, unseen, toEnd } = useReader(
    thread,
    markedAt,
    sending,
  );

  return (
    <>
      <ReplyWindow conversation={conversation} messages={messages} />
      <PinnedBar conversationId={conversation.id} onJump={(message) => void jump(message)} />
      {conversation.callStatus !== null && <CallCard conversation={conversation} />}
      {/* Keep the pinned post outside the virtual list so it cannot cover comment actions. */}
      {facebookPost && (
        <Suspense fallback={<Skeleton radius="xl" className="mx-4 my-2 h-28" aria-hidden />}>
          <FacebookPostPreview key={conversation.id} conversation={conversation} />
        </Suspense>
      )}
      <ScrollArea.Root className={cn('relative flex-1', facebookPost ? 'min-h-52' : 'min-h-0')}>
        <ScrollArea.Viewport ref={viewport}>
          {messages.length === 0 && !sending ? (
            <Empty className="mt-16">
              <Empty.Header>
                <Empty.Media>
                  <IconMessageCircle />
                </Empty.Media>
                <Empty.Description>
                  {t('no-messages-yet', 'No messages yet. Write the first one below.')}
                </Empty.Description>
              </Empty.Header>
            </Empty>
          ) : (
            <MessageRows
              conversation={conversation}
              thread={thread}
              customer={customer}
              shift={shift}
              rows={rows}
              viewport={viewport}
              onScroll={onScroll}
              onResize={onResize}
              marked={marked}
              quoteOf={quoteOf}
              replyOf={replyOf}
              sending={sending}
              email={email}
            />
          )}
          <LoadPage paging={thread} newer />
        </ScrollArea.Viewport>
        <ScrollArea.Bar />
        <LatestButton shown={!atEnd && messages.length > 0} unseen={unseen} onClick={toEnd} />
      </ScrollArea.Root>
      {isCommentThread(conversation) && (
        <CommentComposer conversation={conversation} send={send} messages={messages} />
      )}
    </>
  );
};

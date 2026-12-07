import { IconArrowDown, IconMessageCircle } from '@tabler/icons-react';
import { Button, cn, Empty, ScrollArea, Skeleton, toIsoDay, useFormat } from 'erxes-ui';
import { Fragment, lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type CustomContainerComponentProps, Virtualizer } from 'virtua';
import { type Conversation, type Message, useMessages } from './queries.ts';
import { LoadPage } from '~/shared/List.tsx';
import { takesNotesOnly } from '~/shared/kinds.tsx';
import { useCustomer } from '~/shared/Person.tsx';
import type { Sending, useSendMessage } from './changes.ts';
import { focusComposer } from './ComposerEditor.tsx';
import { useQuote } from './composerDraft.ts';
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

/** Separates the attached post from the comments it started. */
const CommentsDivider = () => {
  const { t } = useTranslation('frontline');

  return (
    <div className="mx-auto w-full max-w-4xl px-4">
      <div className="flex items-center gap-3 py-3">
        <hr className="flex-1 border-border" />
        <span className="text-xs font-medium leading-5 text-muted-foreground">
          {t('comments-on-this-post', 'Comments on this post')}
        </span>
        <hr className="flex-1 border-border" />
      </div>
    </div>
  );
};

/**
 * Below the thread while the reader is up in its history: how many messages came since, or a way
 * back to the newest. It fades in, so it doesn't jump at a reader who scrolled up a line.
 */
const LatestButton = ({ shown, onClick }: { shown: boolean; onClick: () => void }) => {
  const { t } = useTranslation('frontline');

  return (
    <div
      inert={!shown}
      aria-hidden={!shown}
      className={cn('flex h-8 shrink-0 justify-center transition-opacity', !shown && 'opacity-0')}
    >
      <Button
        type="button"
        variant="overlay"
        size="icon"
        className="size-8"
        aria-label={t('scroll-to-latest-messages', 'Scroll to latest messages')}
        onClick={onClick}
      >
        <IconArrowDown aria-hidden />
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
  const replies = !takesNotesOnly(conversation.kind);
  const textOf = (text: string) => text || t('a-file', 'A file');

  const quoteOf = (message: Message): QuoteLink | undefined => {
    const { replyToId, quotedContent } = message;

    if (!replyToId) return undefined;

    const loaded = messages.find((other) => other.id === replyToId);

    // The API found no quoted message, so there is none to load.
    if (!loaded && quotedContent === null)
      return { text: t('earlier-message', 'An earlier message'), onJump: gone };

    return {
      text: textOf(loaded ? quoteText(loaded) : (quotedContent ?? '')),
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

/** One virtual row for the message, with the original post attached to the thread's first row. */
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
  facebookPost,
  email,
}: {
  conversation: Conversation;
  thread: ReturnType<typeof useMessages>;
  customer: ReturnType<typeof useCustomer>;
  shift: boolean;
  rows: ReturnType<typeof useReader>['rows'];
  viewport: ReturnType<typeof useReader>['viewport'];
  onScroll: ReturnType<typeof useReader>['onScroll'];
  onResize: ReturnType<typeof useReader>['onResize'];
  marked?: string;
  quoteOf: ReturnType<typeof useQuotes>['quoteOf'];
  replyOf: ReturnType<typeof useQuotes>['replyOf'];
  sending?: Sending;
  facebookPost: boolean;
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
                (facebookPost && Boolean(message.externalId) && !message.internal)
              }
              marked={message.id === marked}
              quote={quoteOf(message)}
              onReply={replyOf(message)}
              onEmailAction={email.actionOf(message)}
              emailComposer={email.cardOf(message)}
              facebookPost={facebookPost}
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

  const actionOf = (message: Message) =>
    conversation.kind === 'mail' && !message.internal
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
  const customer = useCustomer(conversation.customerId);
  const email = useEmailCompose(conversation, send);
  const shift = usePrepended(messages);
  const jumps = useJump(thread);
  const { marked, markedAt, jump } = jumps;
  const { quoteOf, replyOf } = useQuotes(conversation, messages, jumps);

  const facebookPost = conversation.kind === 'facebook-post';

  const { rows, viewport, onScroll, onResize, atEnd, toEnd } = useReader(thread, markedAt, sending);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <PinnedBar conversationId={conversation.id} onJump={(message) => void jump(message)} />
      <ScrollArea.Root className="relative min-h-0 flex-1">
        <ScrollArea.Viewport ref={viewport}>
          {facebookPost && (
            <Suspense
              fallback={
                <div className="sticky top-0 z-20 bg-background px-4 pt-2 pb-2">
                  <Skeleton radius="xl" className="mx-auto h-28 w-full max-w-4xl" aria-hidden />
                </div>
              }
            >
              <FacebookPostPreview key={conversation.id} conversation={conversation} />
            </Suspense>
          )}
          {facebookPost && <CommentsDivider />}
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
              facebookPost={facebookPost}
              email={email}
            />
          )}
          <LoadPage paging={thread} newer />
        </ScrollArea.Viewport>
        <ScrollArea.Bar />
      </ScrollArea.Root>
      <LatestButton shown={!atEnd && messages.length > 0} onClick={toEnd} />
    </div>
  );
};

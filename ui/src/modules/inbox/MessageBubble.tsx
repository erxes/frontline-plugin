import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconClock,
  IconLock,
  IconMailForward,
  IconRefresh,
  IconRobot,
} from '@tabler/icons-react';
import { Button, cn, Editor, editorText, toIsoDay, useFormat } from 'erxes-ui';
import { type ReactNode, type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SentSurvey } from '~/modules/surveys/SurveyMessage.tsx';
import { MemberLine, PersonAvatar } from '~/shared/Person.tsx';
import { isChat } from '~/shared/kinds.tsx';
import type { Message } from './queries.ts';
import { AgentBlocks } from './AgentBlocks.tsx';
import { useEditMessage, useRetryMessage } from './changes.ts';
import { BubbleRow } from './BubbleRow.tsx';
import type { EmailComposeMode } from './EmailReplyCard.tsx';
import { Attachments, LinkPreviews } from './MessageContent.tsx';
import { Reactions } from './Reactions.tsx';
import { useSendShortcut } from './useSendShortcut.ts';

/** Who wrote the message: the customer, a member, or the bot when it has neither. */
const Author = ({ message, customerName }: { message: Message; customerName: string }) => {
  const { t } = useTranslation('frontline');

  if (message.customerId) return customerName;

  if (!message.userId)
    return (
      <span className="flex items-center gap-1">
        <IconRobot className="size-3" aria-hidden />
        {t('bot', 'Bot')}
      </span>
    );

  return <MemberLine id={message.userId} size="sm" />;
};

/**
 * Scrolls the edit box's buttons into view as it opens. On the newest message the taller box
 * would end below the thread, and Save would move under the pointer as the list scrolled to it.
 */
const reveal = (buttons: HTMLDivElement | null) => buttons?.scrollIntoView({ block: 'nearest' });

/** The member's own message in the editor, saved with Save or Ctrl or ⌘ with Enter. */
const EditBox = ({ message, onDone }: { message: Message; onDone: () => void }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditMessage();
  // Empty until the member changes something.
  const [html, setHtml] = useState('');

  const save = (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();

    if (!editorText(html)) return onDone();

    edit.mutate({ id: message.id, html }, { onSuccess: onDone });
  };

  const shortcut = useSendShortcut({ send: save, cancel: onDone });

  return (
    <form ref={shortcut} onSubmit={save} className="flex flex-col gap-2">
      <Editor
        label={t('edit-message', 'Edit message')}
        initialContent={message.html ?? message.content}
        isHTML
        sideMenu={false}
        className="min-h-16"
        onChange={setHtml}
      />
      <div ref={reveal} className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          {t('cancel', 'Cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={edit.isPending}>
          {t('save', 'Save')}
        </Button>
      </div>
    </form>
  );
};

/** When a message was written, and whether it was edited or is internal. */
const Marks = ({ message }: { message: Message }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  return (
    <>
      <time dateTime={message.createdAt.toISOString()} title={format.dateTime(message.createdAt)}>
        {format.time(message.createdAt)}
      </time>
      {message.editedAt && <span>{t('edited', 'Edited')}</span>}
      {message.internal && <IconLock className="size-3" aria-hidden />}
    </>
  );
};

/**
 * Under each of the team's replies that hasn't reached the customer: on its way while its
 * provider is asked, or not delivered, with a button that sends it again.
 */
const Delivery = ({ message }: { message: Message }) => {
  const { t } = useTranslation('frontline');
  const retry = useRetryMessage();

  if (message.deliveryStatus === 'queued' || message.deliveryStatus === 'sending')
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <IconClock className="size-3" aria-hidden />
        {t('sending', 'Sending')}
      </span>
    );

  if (message.deliveryStatus !== 'failed') return null;

  return (
    <span className="flex items-center gap-1 text-xs text-destructive-text">
      <IconAlertTriangle className="size-3" aria-hidden />
      {t('not-delivered', 'Not delivered')}
      <Button
        variant="ghost"
        size="xs"
        disabled={retry.isPending}
        onClick={() => retry.mutate({ id: message.id })}
      >
        <IconRefresh />
        {t('send-again', 'Send again')}
      </Button>
    </span>
  );
};

/** Two messages from one author this close together read as one run, under one name. */
const RUN_MS = 5 * 60_000;

/** Whether `message` continues the run of the one before it: the same author, minutes apart. */
export const continues = (message: Message, previous: Message | undefined) =>
  previous !== undefined &&
  previous.customerId === message.customerId &&
  previous.userId === message.userId &&
  previous.internal === message.internal &&
  message.createdAt.getTime() - previous.createdAt.getTime() < RUN_MS &&
  toIsoDay(message.createdAt) === toIsoDay(previous.createdAt);

/** What a quote of the message shows: its text, else the name of its first file. */
export const quoteText = (message: Pick<Message, 'content' | 'attachments'>) =>
  message.content || message.attachments[0]?.name || '';

/**
 * What the message carries under its text: its files, what a core agent showed with its answer,
 * previews of its links, and a survey.
 */
const Carried = ({ message }: { message: Message }) => (
  <>
    <Attachments files={message.attachments} />
    <AgentBlocks blocks={message.blocks} />
    <LinkPreviews message={message} />
    {message.surveyId && <SentSurvey surveyId={message.surveyId} />}
  </>
);

/** The message a reply answers, over the reply; a click goes to it in the thread. */
export type QuoteLink = { text: string; onJump: () => void };

const QuoteButton = ({ quote }: { quote: QuoteLink }) => {
  const { t } = useTranslation('frontline');

  return (
    <button
      type="button"
      className="flex max-w-full items-center gap-1 rounded-md border-l-2 border-primary bg-muted px-2 py-1 text-left text-xs text-muted-foreground hover:text-foreground"
      aria-label={t('go-to-quoted', 'Go to the message it answers: {{text}}', { text: quote.text })}
      onClick={quote.onJump}
    >
      <IconArrowBackUp className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{quote.text}</span>
    </button>
  );
};

/** Email headers (Subject, From, To, Cc) shown above an email message when present. */
const EmailHeaders = ({ message }: { message: Message }) => {
  const { t } = useTranslation('frontline');

  const hasMeta =
    Boolean(message.mailSubject) ||
    Boolean(message.mailFrom) ||
    message.mailTo.length > 0 ||
    message.mailCc.length > 0;

  if (!hasMeta) return null;

  return (
    <div className="flex flex-col gap-0.5 border-b px-3 py-2 text-xs">
      {message.mailSubject && (
        <span className="text-sm font-medium text-foreground">{message.mailSubject}</span>
      )}
      {message.mailFrom && (
        <span className="truncate text-muted-foreground">
          {t('from', 'From')}: <span className="text-foreground">{message.mailFrom}</span>
        </span>
      )}
      {message.mailTo.length > 0 && (
        <span className="truncate text-muted-foreground">
          {t('to', 'To')}: <span className="text-foreground">{message.mailTo.join(', ')}</span>
        </span>
      )}
      {message.mailCc.length > 0 && (
        <span className="truncate text-muted-foreground">
          {t('cc', 'Cc')}: <span className="text-foreground">{message.mailCc.join(', ')}</span>
        </span>
      )}
    </div>
  );
};

/** Cohesive full-width card for an email message: headers over body and hover tools. */
const EmailCard = ({
  message,
  first,
  onEdit,
}: {
  message: Message;
  first: boolean;
  onEdit: () => void;
}) => (
  <div className="w-full rounded-lg border bg-background">
    <EmailHeaders message={message} />
    <BubbleRow message={message} first={first} mail onEdit={onEdit} />
  </div>
);

/** Inline Reply, Forward and React bar shown beneath an email message. */
const EmailActionRow = ({
  message,
  kind,
  onAction,
}: {
  message: Message;
  kind: string;
  onAction: (mode: EmailComposeMode) => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <div className="mt-1 flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" onClick={() => onAction('reply')}>
        <IconArrowBackUp />
        {t('reply', 'Reply')}
      </Button>
      <Button variant="outline" size="sm" onClick={() => onAction('forward')}>
        <IconMailForward />
        {t('forward', 'Forward')}
      </Button>
      <Reactions message={message} kind={kind} showLabel />
    </div>
  );
};

type BubbleProps = {
  message: Message;
  customer: { name: string; avatarUrl?: string | null };
  kind: string;
  first: boolean;
  /** The message the member just jumped to, outlined for a moment so they find it. */
  marked?: boolean;
  quote?: QuoteLink;
  onReply?: () => void;
  /** Opens the inline Reply or Forward card below an email message. */
  onEmailAction?: (mode: EmailComposeMode) => void;
  /** Inline email reply/forward card rendered beneath this email when open. */
  emailComposer?: ReactNode;
};

const isFormCard = (message: Message) =>
  Boolean(message.customerId) && !message.internal && message.blocks.some((b) => b.kind === 'form');

/**
 * One message: the customer's on the left beside their avatar, the team's on the right. The first
 * of a run carries the author and time; the rest of the run sits close under it, its own time in
 * its tooltip.
 */
export const Bubble = ({
  message,
  customer,
  kind,
  first,
  marked = false,
  quote,
  onReply,
  onEmailAction,
  emailComposer,
}: BubbleProps) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const [editing, setEditing] = useState(false);
  const fromCustomer = Boolean(message.customerId);
  const isMail = kind === 'mail' && !message.internal;

  return (
    <article
      aria-label={message.internal ? t('internal-note', 'Internal note') : t('message', 'Message')}
      title={first ? undefined : format.dateTime(message.createdAt)}
      aria-current={marked || undefined}
      className={cn(
        'group flex gap-2 rounded-md pb-0.5',
        !fromCustomer && 'flex-row-reverse',
        first && 'mt-4',
        marked && 'ring-2 ring-ring',
      )}
    >
      {fromCustomer && (
        <span className="size-8 shrink-0">
          {first && <PersonAvatar name={customer.name} src={customer.avatarUrl} className="mt-7" />}
        </span>
      )}
      <div
        className={cn(
          'flex min-w-0 flex-col gap-1',
          !fromCustomer && 'items-end',
          isChat(kind) ? 'max-w-4/5' : 'flex-1',
        )}
      >
        {first && (
          <span
            className={cn(
              'flex h-6 items-center gap-1.5 text-xs text-muted-foreground',
              !fromCustomer && 'flex-row-reverse',
            )}
          >
            <span className="font-medium text-foreground">
              <Author message={message} customerName={customer.name} />
            </span>
            <span aria-hidden>·</span>
            <Marks message={message} />
          </span>
        )}
        {quote && <QuoteButton quote={quote} />}
        {editing ? (
          <EditBox message={message} onDone={() => setEditing(false)} />
        ) : isMail ? (
          <EmailCard message={message} first={first} onEdit={() => setEditing(true)} />
        ) : (
          !isFormCard(message) && (
            <BubbleRow
              message={message}
              first={first}
              onEdit={() => setEditing(true)}
              onReply={onReply}
            />
          )
        )}
        {!fromCustomer && !message.internal && <Delivery message={message} />}
        <Carried message={message} />
        {isMail && onEmailAction ? (
          <EmailActionRow message={message} kind={kind} onAction={onEmailAction} />
        ) : (
          <Reactions message={message} kind={kind} />
        )}
        {emailComposer}
      </div>
    </article>
  );
};

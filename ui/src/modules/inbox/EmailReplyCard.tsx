import { contactQueries } from '@erxes/core-contract/client';
import { IconLoader2, IconSend, IconX } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, editorText, Separator } from 'erxes-ui';
import { type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import type { Attachment } from '~/shared/Files.tsx';
import { type useSendMessage, useInboxChange } from './changes.ts';
import { AttachButton, AttachedFiles, useComposerFiles } from './ComposerFiles.tsx';
import { CardEditor, cardLook, ShortcutHint } from './ComposerEditor.tsx';
import { MailHeaderFields } from './MailFields.tsx';
import type { Conversation, Message } from './queries.ts';
import { useSlashItems } from './slashItems.tsx';
import { TemplatePicker } from './TemplatePicker.tsx';
import { useSendShortcut } from './useSendShortcut.ts';

export type EmailComposeMode = 'reply' | 'forward';

const prefixSubject = (subject: string | null, prefix: 'Re:' | 'Fwd:') => {
  const clean = (subject ?? '').trim();

  if (!clean) return prefix === 'Fwd:' ? 'Fwd:' : '';

  return clean.toLowerCase().startsWith(prefix.toLowerCase()) ? clean : `${prefix} ${clean}`;
};

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const forwardQuoteHtml = (message: Message) => {
  const lines = [
    '---------- Forwarded message ---------',
    message.mailFrom ? `From: ${message.mailFrom}` : '',
    message.mailSubject ? `Subject: ${message.mailSubject}` : '',
    message.mailTo.length > 0 ? `To: ${message.mailTo.join(', ')}` : '',
  ].filter(Boolean);

  const header = lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('');

  const body =
    message.html ??
    message.content
      .split('\n')
      .map((line) => `<p>${escapeHtml(line)}</p>`)
      .join('');

  return `<p></p>${header}<p></p>${body}`;
};

type FooterProps = {
  channelId: string;
  files: ReturnType<typeof useComposerFiles>;
  attachments: Attachment[];
  onAttachments: (update: (files: Attachment[]) => Attachment[]) => void;
  onTemplate: (content: string) => void;
  busy: boolean;
  disabled: boolean;
  onClose: () => void;
};

const reveal = (node: HTMLDivElement | null) => node?.scrollIntoView({ block: 'nearest' });

const EmailReplyFooter = ({
  channelId,
  files,
  attachments,
  onAttachments,
  onTemplate,
  busy,
  disabled,
  onClose,
}: FooterProps) => {
  const { t } = useTranslation('frontline');

  return (
    <>
      <AttachedFiles
        files={files}
        attachments={attachments}
        onRemove={(file) =>
          onAttachments((current) => current.filter((other) => other.url !== file.url))
        }
      />
      <div ref={reveal} className="flex min-w-0 items-center gap-1 border-t px-3 py-2">
        <TemplatePicker channelId={channelId} onPick={onTemplate} />
        <AttachButton files={files} />
        <Separator orientation="vertical" className="mx-1 h-4" />
        <ShortcutHint action={t('shortcut-send', 'to send')} />
        <span className="flex-1" />
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
          {t('discard', 'Discard')}
        </Button>
        <Button type="submit" size="sm" disabled={disabled}>
          {busy ? (
            <IconLoader2 aria-hidden className="animate-spin motion-reduce:animate-none" />
          ) : (
            <IconSend />
          )}
          {t('send', 'Send')}
        </Button>
      </div>
    </>
  );
};

type ReplyProps = {
  mode: EmailComposeMode;
  conversation: Conversation;
  message: Message;
  send: ReturnType<typeof useSendMessage>;
  onClose: () => void;
};

const templateParagraphs = (content: string) =>
  editorText(content)
    .split('\n')
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');

const initialHeaders = (isForward: boolean, message: Message, customerEmail?: string | null) => {
  const customer = customerEmail?.toLowerCase();

  const replyTo = message.customerId
    ? message.mailFrom
      ? [message.mailFrom]
      : customer
        ? [customer]
        : []
    : message.mailTo.length > 0
      ? message.mailTo
      : customer
        ? [customer]
        : [];

  return {
    to: isForward ? [] : replyTo,
    toEdited: false,
    cc: isForward ? [] : message.mailCc,
    bcc: [] as string[],
    showCc: !isForward && message.mailCc.length > 0,
    showBcc: false,
    subject: prefixSubject(message.mailSubject, isForward ? 'Fwd:' : 'Re:'),
  };
};

const useForwardMail = (onClose: () => void) => {
  const inboxChange = useInboxChange();

  return useMutation(
    orpc.integrations.mail.forward.mutationOptions({
      ...inboxChange,
      onSuccess: () => {
        inboxChange.onSuccess();
        onClose();
      },
    }),
  );
};

const useEmailReplyState = ({ mode, conversation, message, send, onClose }: ReplyProps) => {
  const isForward = mode === 'forward';

  const customerEmail = useQuery(contactQueries.customer(conversation.customerId)).data
    ?.primaryEmail;

  const [headers, setHeaders] = useState(() => initialHeaders(isForward, message, customerEmail));
  const [html, setHtml] = useState(() => (isForward ? forwardQuoteHtml(message) : ''));
  const [version, setVersion] = useState(0);

  const [attachments, setAttachments] = useState<Attachment[]>(() =>
    isForward ? message.attachments : [],
  );

  const files = useComposerFiles(false, (_, file) =>
    setAttachments((current) => [...current, file]),
  );

  const forward = useForwardMail(onClose);

  const effectiveTo =
    !isForward && !headers.toEdited && headers.to.length === 0 && customerEmail
      ? [customerEmail.toLowerCase()]
      : headers.to;

  const busy = files.uploading || send.isPending || forward.isPending;

  const disabled =
    busy ||
    (!editorText(html) && attachments.length === 0) ||
    effectiveTo.length === 0 ||
    (isForward && !headers.subject.trim());

  const submit = (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();

    if (disabled) return;

    const subject = headers.subject.trim();

    if (isForward) {
      forward.mutate({
        messageId: message.id,
        to: effectiveTo,
        cc: headers.cc,
        bcc: headers.bcc,
        subject,
        html,
        attachments,
      });

      return;
    }

    send.mutate(
      {
        conversationId: conversation.id,
        html,
        attachments,
        internal: false,
        replyToId: message.id,
        mailTo: effectiveTo,
        mailCc: headers.cc,
        mailBcc: headers.bcc,
        mailSubject: subject,
      },
      { onSuccess: onClose },
    );
  };

  const insertTemplate = (content: string) => {
    setHtml((current) => (editorText(current) ? current : '') + templateParagraphs(content));
    setVersion((count) => count + 1);
  };

  return {
    isForward,
    headers: { ...headers, to: effectiveTo },
    setHeaders,
    html,
    setHtml,
    version,
    attachments,
    setAttachments,
    files,
    busy,
    disabled,
    submit,
    insertTemplate,
  };
};

/**
 * Inline email reply or forward card rendered directly beneath an email message: From, To with
 * Cc/Bcc toggles, editable Subject, rich body editor, attachments, templates and Discard/Send.
 */
export const EmailReplyCard = (props: ReplyProps) => {
  const { t } = useTranslation('frontline');
  const { conversation, onClose } = props;
  const state = useEmailReplyState(props);
  const slashItems = useSlashItems({ channelId: conversation.channelId });
  const shortcut = useSendShortcut({ send: state.submit, cancel: onClose });
  const heading = state.isForward ? t('forward', 'Forward') : t('reply', 'Reply');

  return (
    <form
      ref={shortcut}
      onSubmit={state.submit}
      {...state.files.cardHandlers}
      aria-label={heading}
      className={`${cardLook(false)} mt-2 w-full`}
    >
      <div className="flex items-center justify-between border-b px-3 py-2">
        <span className="text-xs font-medium">{heading}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label={t('discard', 'Discard')}
          onClick={onClose}
        >
          <IconX />
        </Button>
      </div>
      <MailHeaderFields
        from={<span className="truncate text-sm">{conversation.integrationName}</span>}
        to={state.headers.to}
        onTo={(to) => state.setHeaders((prev) => ({ ...prev, to, toEdited: true }))}
        cc={state.headers.cc}
        onCc={(cc) => state.setHeaders((prev) => ({ ...prev, cc }))}
        bcc={state.headers.bcc}
        onBcc={(bcc) => state.setHeaders((prev) => ({ ...prev, bcc }))}
        showCc={state.headers.showCc}
        onShowCc={() => state.setHeaders((prev) => ({ ...prev, showCc: true }))}
        showBcc={state.headers.showBcc}
        onShowBcc={() => state.setHeaders((prev) => ({ ...prev, showBcc: true }))}
        subject={state.headers.subject}
        onSubject={(subject) => state.setHeaders((prev) => ({ ...prev, subject }))}
      />
      <CardEditor
        key={state.version}
        tall={false}
        label={t('message', 'Message')}
        placeholder={t('write-email-placeholder', 'Write your message...')}
        initialContent={state.html}
        isHTML
        slashMenuOnTop
        additionalSlashMenuItems={slashItems}
        onChange={state.setHtml}
      />
      <EmailReplyFooter
        channelId={conversation.channelId}
        files={state.files}
        attachments={state.attachments}
        onAttachments={state.setAttachments}
        onTemplate={state.insertTemplate}
        busy={state.busy}
        disabled={state.disabled}
        onClose={onClose}
      />
    </form>
  );
};

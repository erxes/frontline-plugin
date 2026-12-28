import { contactQueries } from '@erxes/core-contract/client';
import { IconX } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from 'erxes-ui';
import { type SubmitEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { type useSendMessage, useInboxChange } from './changes.ts';
import { useComposerFiles } from './ComposerFiles.tsx';
import { CardEditor, cardLook } from './ComposerEditor.tsx';
import { type EmailComposeMode, isBlank, useMailReply } from './unsentMail.ts';
import { MailComposeFooter, MailHeaderFields, templateParagraphs } from './MailFields.tsx';
import type { Conversation, Message } from './queries.ts';
import { useSlashItems } from './slashItems.tsx';
import { useSendShortcut } from './useSendShortcut.ts';

const scrollTo = (node: HTMLDivElement | null) => node?.scrollIntoView({ block: 'nearest' });

type ReplyProps = {
  mode: EmailComposeMode;
  conversation: Conversation;
  message: Message;
  send: ReturnType<typeof useSendMessage>;
  /** Whether the card scrolls into view as it opens. */
  reveal: boolean;
  /** The member changed something in the card. */
  onEdit: () => void;
  onClose: () => void;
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

const useEmailReplyState = ({
  mode,
  conversation,
  message,
  send,
  onEdit,
  onClose,
}: Omit<ReplyProps, 'reveal'>) => {
  const isForward = mode === 'forward';

  const customerEmail = useQuery(contactQueries.customer(conversation.customerId)).data
    ?.primaryEmail;

  const reply = useMailReply(mode, message, customerEmail?.toLowerCase());
  const { value, attach, clear } = reply;
  const [showCc, setShowCc] = useState(() => value.cc.length > 0);
  const [showBcc, setShowBcc] = useState(() => value.bcc.length > 0);
  const [version, setVersion] = useState(0);
  const closed = useRef(false);

  const edit = (patch: Parameters<typeof reply.edit>[0]) => {
    onEdit();
    reply.edit(patch);
  };

  // A file still uploading as the card closes brings no draft back.
  const files = useComposerFiles(false, (_, file) => {
    if (!closed.current) attach(file);
  });

  const close = () => {
    closed.current = true;
    clear();
    onClose();
  };

  const forward = useForwardMail(close);
  const { to, cc, bcc, html, attachments } = value;
  const subject = value.subject.trim();
  const busy = files.uploading || send.isPending || forward.isPending;

  const disabled =
    busy ||
    (isBlank(html) && attachments.length === 0) ||
    to.length === 0 ||
    (isForward && !subject);

  const submit = (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();

    if (disabled) return;

    if (isForward) {
      forward.mutate({ messageId: message.id, to, cc, bcc, subject, html, attachments });

      return;
    }

    // The draft goes once the reply is sent, also when the member has left the thread by then,
    // so it can't be sent twice. A refused one stays, and `send` shows why.
    void send
      .mutateAsync({
        conversationId: conversation.id,
        html,
        attachments,
        internal: false,
        replyToId: message.id,
        mailTo: to,
        mailCc: cc,
        mailBcc: bcc,
        mailSubject: subject,
      })
      .then(close, () => undefined);
  };

  const insertTemplate = (content: string) => {
    edit({ html: (isBlank(html) ? '' : html) + templateParagraphs(content) });
    setVersion((count) => count + 1);
  };

  return {
    isForward,
    value,
    edit,
    showCc,
    setShowCc,
    showBcc,
    setShowBcc,
    version,
    files,
    busy,
    disabled,
    submit,
    insertTemplate,
    close,
  };
};

/**
 * Inline email reply or forward card rendered directly beneath an email message: From, To with
 * Cc/Bcc toggles, editable Subject, rich body editor, attachments, templates and Discard/Send. What
 * is written stays as the member's draft until it is sent or discarded.
 */
export const EmailReplyCard = (props: ReplyProps) => {
  const { t } = useTranslation('frontline');
  const { conversation, reveal } = props;
  const state = useEmailReplyState(props);
  const slashItems = useSlashItems({ channelId: conversation.channelId });
  const shortcut = useSendShortcut({ send: state.submit, cancel: state.close });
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
          onClick={state.close}
        >
          <IconX />
        </Button>
      </div>
      <MailHeaderFields
        from={<span className="truncate text-sm">{conversation.integrationName}</span>}
        to={state.value.to}
        onTo={(to) => state.edit({ to, toEdited: true })}
        cc={state.value.cc}
        onCc={(cc) => state.edit({ cc })}
        bcc={state.value.bcc}
        onBcc={(bcc) => state.edit({ bcc })}
        showCc={state.showCc}
        onShowCc={() => state.setShowCc(true)}
        showBcc={state.showBcc}
        onShowBcc={() => state.setShowBcc(true)}
        subject={state.value.subject}
        onSubject={(subject) => state.edit({ subject })}
      />
      <CardEditor
        key={state.version}
        tall={false}
        label={t('message', 'Message')}
        placeholder={t('write-email-placeholder', 'Write your message...')}
        initialContent={state.value.html}
        isHTML
        slashMenuOnTop
        additionalSlashMenuItems={slashItems}
        onChange={(html) => state.edit({ html })}
      />
      <MailComposeFooter
        channelId={conversation.channelId}
        files={state.files}
        attachments={state.value.attachments}
        onAttachments={(update) => state.edit({ attachments: update(state.value.attachments) })}
        onTemplate={state.insertTemplate}
        busy={state.busy}
        disabled={state.disabled}
        onDiscard={state.close}
        footerRef={reveal ? scrollTo : undefined}
      />
    </form>
  );
};

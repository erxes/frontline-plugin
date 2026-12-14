import { IconLoader2, IconSend } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Textarea } from 'erxes-ui';
import type { SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { orpc } from '~/orpc.ts';
import { draftsOf, useDraft } from '~/shared/drafts.ts';
import { useMinute, useRefusal } from '~/shared/hooks.ts';
import { isCommentThread } from './composerDraft.ts';
import { type Conversation, refreshInbox, type Message, useOpenConversation } from './queries.ts';
import { useSendShortcut } from './useSendShortcut.ts';

export const ReplyWindow = ({
  conversation,
  messages,
}: {
  conversation: Conversation;
  messages: Message[];
}) => {
  const { t } = useTranslation('frontline');
  const now = useMinute();

  if (!['facebook', 'instagram'].includes(conversation.kind) || isCommentThread(conversation))
    return null;
  const last = messages.findLast((message) => message.customerId);

  if (!last || now - last.createdAt.getTime() < 24 * 60 * 60_000) return null;

  return (
    <p className="px-3 py-1 text-xs text-warning-text">
      {t(
        'meta-reply-window',
        'The 24-hour reply window closed. Only human support replies are allowed for up to seven days. After that, wait for a new message.',
      )}
    </p>
  );
};

const privateDrafts = draftsOf('private-comment', z.string());
const WINDOW_MS = 7 * 24 * 60 * 60_000;

type Refusal = Message['privateRefusal'];

const refusalOf = (comment: Message): Refusal =>
  comment.privateStatus === 'unknown' || comment.privateStatus === 'sending'
    ? 'uncertain'
    : comment.privateRefusal;

const Reason = ({ code }: { code: NonNullable<Refusal> }) => {
  const { t } = useTranslation('frontline');

  const reasons = {
    already_sent: t('private-already-sent', 'This comment already has a private reply.'),
    uncertain: t(
      'private-uncertain',
      'Delivery unconfirmed. Check the private inbox before following up.',
    ),
    window_expired: t('private-window', 'The seven-day private reply window has closed.'),
    missing_permission: t(
      'private-permission',
      'Ask an admin to grant messaging access and reconnect the account.',
    ),
    token_expired: t('private-token', 'Reconnect the account before trying again.'),
    rate_limited: t('private-rate', 'Meta is limiting messages. Try again later.'),
    wrong_account: t('private-account', 'This comment belongs to another account.'),
    message_too_long: t('private-length', 'Shorten the private message and try again.'),
    reply_not_allowed: t('private-blocked', 'Meta does not allow private replies to this comment.'),
    unsupported_recipient: t('private-recipient', 'This person cannot receive a private reply.'),
    meta_refused: t('private-refused', 'Meta refused the private reply. Check the account.'),
  };

  return <span className="text-xs text-warning-text">{reasons[code]}</span>;
};

export const PrivateOutcome = ({
  comment,
  code = refusalOf(comment),
  sent = false,
  chatId,
}: {
  comment: Message;
  code?: Refusal;
  sent?: boolean;
  chatId?: string | null;
}) => {
  const { t } = useTranslation('frontline');
  const [, open] = useOpenConversation();
  const id = chatId ?? comment.privateConversationId;

  if (!sent && comment.privateStatus !== 'sent') return code && <Reason code={code} />;

  return (
    <span className="inline-flex items-center gap-1 text-xs text-success-text">
      {code === 'already_sent'
        ? t('private-already-sent', 'This comment already has a private reply.')
        : t('sent-privately', 'Sent privately')}
      {id ? (
        <Button variant="link" size="xs" onClick={() => void open(id)} type="button">
          {t('open-private-chat', 'Open private chat')}
        </Button>
      ) : (
        <span className="text-muted-foreground">
          {t('private-chat-missing', 'Chat unavailable here. Check the Meta inbox.')}
        </span>
      )}
    </span>
  );
};

/** Text only. A refusal, timeout or lost connection leaves this comment's private draft intact. */
export const PrivateMessage = ({ comment, commentId }: { comment: Message; commentId: string }) => {
  const { t } = useTranslation('frontline');
  const queryClient = useQueryClient();
  const { value, save } = useDraft(privateDrafts, comment.id, '');
  const expired = useMinute() >= comment.createdAt.getTime() + WINDOW_MS;

  const send = useMutation(
    orpc.integrations.meta.privateReply.mutationOptions({
      retry: false,
      onError: useRefusal(),
      onSuccess: (result, input) => {
        if (result.sent) save((current) => (current.trim() === input.message ? '' : current));
      },
      onSettled: () => refreshInbox(queryClient),
    }),
  );

  const sent = comment.privateStatus === 'sent' || send.data?.sent === true;

  const code = expired
    ? 'window_expired'
    : send.error
      ? 'uncertain'
      : (send.data?.code ?? refusalOf(comment));

  const locked =
    sent ||
    send.isPending ||
    Boolean(
      code &&
      !['message_too_long', 'token_expired', 'missing_permission', 'rate_limited'].includes(code),
    );

  const disabled = locked || !value.trim();

  const submit = (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();

    if (!disabled)
      send.mutate({ conversationId: comment.conversationId, commentId, message: value.trim() });
  };

  const shortcut = useSendShortcut({ send: submit });

  return (
    <form data-composer ref={shortcut} className="flex flex-col gap-2 p-2" onSubmit={submit}>
      {(!locked || value) && (
        <Textarea
          variant="ghost"
          aria-label={t('private-message', 'Private message')}
          placeholder={t(
            'private-placeholder',
            'Write one private message. Only the commenter will see it.',
          )}
          value={value}
          readOnly={locked}
          onChange={(event) => {
            const next = event.target.value;
            save(() => next);
          }}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <output className="min-w-0 flex-1">
          <PrivateOutcome
            comment={comment}
            sent={sent}
            code={code}
            chatId={send.data?.conversationId}
          />
        </output>
        {!sent && (
          <Button type="submit" disabled={disabled}>
            {send.isPending ? (
              <IconLoader2 className="animate-spin motion-reduce:animate-none" />
            ) : (
              <IconSend />
            )}
            {t('send-privately', 'Send privately')}
          </Button>
        )}
      </div>
    </form>
  );
};

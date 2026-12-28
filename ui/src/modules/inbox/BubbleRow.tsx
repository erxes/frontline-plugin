import {
  IconArrowBackUp,
  IconCopy,
  IconMailForward,
  IconPencil,
  IconPin,
  IconPinnedOff,
  IconTrash,
} from '@tabler/icons-react';
import { Button, cn, useConfirm, useFormat } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useCopy } from '~/shared/hooks.ts';
import type { Message } from './queries.ts';
import { useDeleteMessage, usePinMessage } from './changes.ts';
import type { EmailComposeMode } from './EmailReplyCard.tsx';
import { MessageBody } from './MessageContent.tsx';
import { Reactions } from './Reactions.tsx';

/** In place of a deleted message's text: only that there was one. */
const DeletedBody = () => {
  const { t } = useTranslation('frontline');

  return (
    <span className="flex items-center gap-1.5 rounded-2xl border border-dashed px-3.5 py-2 text-sm text-muted-foreground italic">
      <IconTrash className="size-3.5" aria-hidden />
      {t('message-deleted', 'Message deleted')}
    </span>
  );
};

/** Deletes a sent reply at its provider, once the member confirms. */
const DeleteButton = ({ id }: { id: string }) => {
  const { t } = useTranslation('frontline');
  const remove = useDeleteMessage();
  const { confirm } = useConfirm();

  const ask = async () => {
    await confirm({
      message: t('delete-message-confirm', 'Delete this message for the customer too?'),
      options: {
        okLabel: t('delete', 'Delete'),
        description: t('action-permanent', 'This action is permanent and cannot be undone.'),
      },
    });
    remove.mutate({ id });
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-6 opacity-0 group-hover:opacity-100 focus:opacity-100"
      aria-label={t('delete-message', 'Delete message')}
      disabled={remove.isPending}
      onClick={() => void ask()}
    >
      <IconTrash />
    </Button>
  );
};

/**
 * Reply, copy, pin, edit and delete, beside the bubble on hover or focus; a pinned message keeps
 * its unpin button in view. Reply shows where a reply can answer one message.
 */
const MessageTools = ({
  message,
  onEdit,
  onReply,
}: {
  message: Message;
  onEdit: () => void;
  onReply?: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const pin = usePinMessage();
  const copy = useCopy();
  const pinned = Boolean(message.pinnedAt);

  return (
    <>
      {onReply && (
        <Button
          variant="ghost"
          size="icon"
          className="size-6 opacity-0 group-hover:opacity-100 focus:opacity-100"
          aria-label={t('reply-to-message', 'Reply to this message')}
          onClick={onReply}
        >
          <IconArrowBackUp />
        </Button>
      )}
      {message.content && (
        <Button
          variant="ghost"
          size="icon"
          className="size-6 opacity-0 group-hover:opacity-100 focus:opacity-100"
          aria-label={t('copy-text', 'Copy text')}
          onClick={() => void copy(message.content)}
        >
          <IconCopy />
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        className={cn('size-6', !pinned && 'opacity-0 group-hover:opacity-100 focus:opacity-100')}
        aria-label={pinned ? t('unpin', 'Unpin') : t('pin', 'Pin')}
        onClick={() => pin.mutate({ id: message.id, pinned: !pinned })}
      >
        {pinned ? <IconPinnedOff /> : <IconPin />}
      </Button>
      {message.canEdit && (
        <Button
          variant="ghost"
          size="icon"
          className="size-6 opacity-0 group-hover:opacity-100 focus:opacity-100"
          aria-label={t('edit-message', 'Edit message')}
          onClick={onEdit}
        >
          <IconPencil />
        </Button>
      )}
      {message.canDelete && <DeleteButton id={message.id} />}
    </>
  );
};

/**
 * The bubble and, beside it by its first line however tall it is, its tools; a message after the
 * first of its run shows its time there on hover, since it has no line of its own.
 */
export const BubbleRow = ({
  message,
  first,
  mail = false,
  onEdit,
  onReply,
}: {
  message: Message;
  first: boolean;
  mail?: boolean;
  onEdit: () => void;
  onReply?: () => void;
}) => {
  const format = useFormat();
  const fromCustomer = Boolean(message.customerId);

  return (
    <span
      className={cn(
        'flex min-w-0 max-w-full items-start gap-1',
        mail && 'w-full',
        !fromCustomer && !mail && 'flex-row-reverse',
      )}
    >
      {message.deletedAt ? (
        <DeletedBody />
      ) : (
        <MessageBody message={message} first={first} mail={mail} />
      )}
      <span
        className={cn(
          'flex shrink-0 items-center gap-0.5 pt-1',
          mail && 'px-2',
          !fromCustomer && !mail && 'flex-row-reverse',
        )}
      >
        {!message.deletedAt && <MessageTools message={message} onEdit={onEdit} onReply={onReply} />}
        {!first && (
          <time
            dateTime={message.createdAt.toISOString()}
            className="px-1 text-xs text-muted-foreground opacity-0 group-hover:opacity-100"
          >
            {format.time(message.createdAt)}
          </time>
        )}
      </span>
    </span>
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
export const EmailCard = ({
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
export const EmailActionRow = ({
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

import type { Client } from '@frontline/api';
import type { InferClientOutputs } from '@orpc/client';
import { IconPaperclip, IconRobot, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  PanelSection,
  Spinner,
  Switch,
  Textarea,
  type TRecordSlotProps,
  useConfirm,
  useFormat,
} from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Delivery } from '@/inbox/Delivery.tsx';
import { useChoices, useTicket } from '@/tickets/queries.ts';
import { orpc } from '~/orpc.ts';
import { type Attachment, FileList, FilePicker } from '~/shared/Files.tsx';
import { useChange } from '~/shared/hooks.ts';
import { ContactChip, MemberChip } from '~/shared/Person.tsx';
import { useIsSupport } from '~/shared/support.ts';

/** How many files one mailed comment takes, as the API allows. */
const MAX_FILES = 20;

/** Where a comment goes as mail, said before it is sent; nothing while no mailbox feeds the pipeline. */
const MailHint = ({ from, to }: { from: string; to: string | null }) => {
  const { t } = useTranslation('frontline');

  return (
    <p className="text-xs text-muted-foreground">
      {to
        ? t('ticket-comment-mailed', 'Emailed to {{to}} from {{from}}', { to, from })
        : t(
            'ticket-comment-no-address',
            'Not emailed: the customer has no address, or theirs bounced. They read it in their ticket.',
          )}
    </p>
  );
};

/** The comment's text; Ctrl or ⌘ with Enter sends it. */
const CommentText = ({
  value,
  isPublic,
  onChange,
}: {
  value: string;
  isPublic: boolean;
  onChange: (value: string) => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <Textarea
      aria-label={t('ticket-comment-body', 'Comment')}
      placeholder={
        isPublic
          ? t('ticket-comment-placeholder-public', 'Write a public comment')
          : t('ticket-comment-placeholder', 'Write to the customer')
      }
      value={value}
      maxLength={5000}
      aria-keyshortcuts="Control+Enter Meta+Enter"
      onKeyDown={(event) => {
        if (
          event.key === 'Enter' &&
          (event.ctrlKey || event.metaKey) &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }
      }}
      onChange={(event) => onChange(event.target.value)}
    />
  );
};

/**
 * Writes a comment on the ticket, to its customer, with files when it is mailed to them too, or,
 * while the ticket shows publicly, to everyone once the member asks so.
 */
const CommentForm = ({ ticketId }: { ticketId: string }) => {
  const { t } = useTranslation('frontline');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<Attachment[]>([]);
  const [toEveryone, setToEveryone] = useState(false);
  const { data: ticket } = useTicket(ticketId);
  const { pipelines } = useChoices();
  const mail = useQuery(orpc.tickets.mailAddress.queryOptions({ input: { ticketId } })).data;

  const add = useMutation(
    orpc.tickets.addComment.mutationOptions(useChange(orpc.tickets.comments.key())),
  );

  const pipeline = pipelines.find((row) => row.id === ticket?.pipelineId);
  const canShow = Boolean(ticket?.isPublic && pipeline?.publicTickets);
  const isPublic = canShow && toEveryone;

  return (
    <form
      className="flex flex-col gap-2 pt-2"
      onSubmit={(event) => {
        event.preventDefault();

        if (!body.trim() || add.isPending) return;
        add.mutate(
          { ticketId, body, isPublic, attachments: files },
          {
            onSuccess: () => {
              setBody('');
              setFiles([]);
            },
          },
        );
      }}
    >
      <CommentText value={body} isPublic={isPublic} onChange={setBody} />
      {mail && <MailHint {...mail} />}
      <FileList
        files={files}
        onRemove={(file) => setFiles((current) => current.filter((one) => one.url !== file.url))}
      />
      <div className="flex items-center justify-end gap-3">
        {mail?.to && files.length < MAX_FILES && (
          <FilePicker
            label={t('attach-file', 'Attach file')}
            icon={<IconPaperclip />}
            onUploaded={(file) => setFiles((current) => [...current, file])}
          />
        )}
        {canShow && (
          <span className="flex items-center gap-2 text-xs">
            <Switch
              aria-label={t('ticket-public', 'Show publicly')}
              checked={toEveryone}
              onCheckedChange={setToEveryone}
            />
            <span aria-hidden>{t('ticket-public', 'Show publicly')}</span>
          </span>
        )}
        <Button type="submit" disabled={!body.trim() || add.isPending}>
          {isPublic
            ? t('ticket-comment-publish', 'Comment publicly')
            : t('ticket-comment-send', 'Send to customer')}
        </Button>
      </div>
    </form>
  );
};

type Comment = InferClientOutputs<Client>['tickets']['comments'][number];

/** Who wrote the comment: a customer, a member, or a bot by mail; and whether it is mail or public. */
const Author = ({ comment }: { comment: Comment }) => {
  const { t } = useTranslation('frontline');

  return (
    <span className="flex min-w-0 items-center gap-2">
      {comment.customerId && (
        <ContactChip
          contentId={comment.customerId}
          placeholder={comment.customerName ?? undefined}
        />
      )}
      <MemberChip id={comment.createdBy} />
      {!comment.customerId && !comment.createdBy && (
        <span className="flex items-center gap-1">
          <IconRobot className="size-3" aria-hidden />
          {t('bot', 'Bot')}
        </span>
      )}
      {comment.messageId && (
        <Badge variant="secondary">{t('ticket-comment-by-email', 'Email')}</Badge>
      )}
      {comment.isPublic && <Badge variant="info">{t('ticket-comment-is-public', 'Public')}</Badge>}
    </span>
  );
};

/**
 * The ticket's Comments tab: what the team and customers wrote on it, and a box to write more, to
 * the ticket's customer or, on a public ticket, to everyone. The team's own notes stay in core's
 * Activity tab. erxes support reads them and writes none.
 */
export const TicketComments = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const { confirm } = useConfirm();
  const support = useIsSupport();
  const change = useChange(orpc.tickets.comments.key());
  const query = useQuery(orpc.tickets.comments.queryOptions({ input: { ticketId: contentId } }));
  const remove = useMutation(orpc.tickets.removeComment.mutationOptions(change));

  const removeOne = async (id: string) => {
    await confirm({
      message: t(
        'ticket-comment-remove-confirm',
        'Remove this comment? Customers no longer see it.',
      ),
      options: { okLabel: t('remove', 'Remove') },
    });
    remove.mutate({ id });
  };

  if (query.isPending) return <Spinner area="lg" />;

  if (query.isError)
    return (
      <p role="alert" className="p-3 text-xs text-destructive-text">
        {query.error.message}
      </p>
    );

  return (
    <PanelSection title={t('ticket-comments', 'Comments')}>
      <p className="text-xs text-muted-foreground">
        {t(
          'ticket-comments-hint',
          "The ticket's customer reads these, and everyone reads the public ones. Notes in Activity stay with the team.",
        )}
      </p>
      <ol className="flex flex-col gap-2 pt-2 empty:hidden">
        {query.data.map((comment) => (
          <li key={comment.id} className="flex flex-col gap-1 rounded-lg border p-2 text-xs">
            <div className="flex min-h-7 items-center justify-between gap-2">
              <Author comment={comment} />
              {comment.canRemove && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('ticket-comment-remove', 'Remove comment')}
                  onClick={() => void removeOne(comment.id)}
                >
                  <IconTrash className="text-muted-foreground" />
                </Button>
              )}
            </div>
            <p className="whitespace-pre-wrap wrap-anywhere empty:hidden">{comment.body}</p>
            <FileList files={comment.attachments} />
            <span className="text-muted-foreground">{format.dateTime(comment.createdAt)}</span>
            {comment.messageId && (
              <Delivery
                messageId={comment.messageId}
                status={comment.deliveryStatus}
                kind="mail"
                onRetried={change.onSuccess}
              />
            )}
          </li>
        ))}
      </ol>
      {!support && <CommentForm ticketId={contentId} />}
    </PanelSection>
  );
};

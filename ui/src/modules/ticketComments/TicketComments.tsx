import { IconTrash } from '@tabler/icons-react';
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
import { useChoices, useTicket } from '@/tickets/queries.ts';
import { orpc } from '~/orpc.ts';
import { useChange } from '~/shared/hooks.ts';
import { ContactChip, MemberChip } from '~/shared/Person.tsx';
import { useIsSupport } from '~/shared/support.ts';

/**
 * Writes a comment on the ticket, to its customer or, while it shows publicly, to everyone once
 * the member asks so.
 */
const CommentForm = ({ ticketId }: { ticketId: string }) => {
  const { t } = useTranslation('frontline');
  const [body, setBody] = useState('');
  const [toEveryone, setToEveryone] = useState(false);
  const { data: ticket } = useTicket(ticketId);
  const { pipelines } = useChoices();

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
        add.mutate({ ticketId, body, isPublic }, { onSuccess: () => setBody('') });
      }}
    >
      <Textarea
        aria-label={t('ticket-comment-body', 'Comment')}
        placeholder={
          isPublic
            ? t('ticket-comment-placeholder-public', 'Write a public comment')
            : t('ticket-comment-placeholder', 'Write to the customer')
        }
        value={body}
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
        onChange={(event) => setBody(event.target.value)}
      />
      <div className="flex items-center justify-end gap-3">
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
              <span className="flex min-w-0 items-center gap-2">
                {comment.customerId ? (
                  <ContactChip
                    contentId={comment.customerId}
                    placeholder={comment.customerName ?? undefined}
                  />
                ) : (
                  <MemberChip id={comment.createdBy} />
                )}
                {comment.isPublic && (
                  <Badge variant="info">{t('ticket-comment-is-public', 'Public')}</Badge>
                )}
              </span>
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
            <p className="whitespace-pre-wrap">{comment.body}</p>
            <span className="text-muted-foreground">{format.dateTime(comment.createdAt)}</span>
          </li>
        ))}
      </ol>
      {!support && <CommentForm ticketId={contentId} />}
    </PanelSection>
  );
};

import { IconPencil, IconSend, IconSparkles, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { InferClientOutputs } from '@orpc/client';
import type { Client } from '@frontline/api';
import { Button, Input, Textarea, useConfirm } from 'erxes-ui';
import type { SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { orpc } from '~/orpc.ts';
import { draftsOf, useDraft } from '~/shared/drafts.ts';
import { useChange } from '~/shared/hooks.ts';
import { useIsSupport } from '~/shared/support.ts';
import { useInboxChange } from './changes.ts';

type MailDraft = InferClientOutputs<Client>['conversations']['mailDrafts']['list'][number];

const Edit = z.object({ subject: z.string(), content: z.string() });

type Edit = z.infer<typeof Edit>;

/** A member's unsaved changes to a draft; null while they aren't editing it. */
const draftEdits = draftsOf('mail-draft-edit', Edit.nullable());

type FormProps = {
  id: string;
  edit: Edit;
  onChange: (change: Partial<Edit>) => void;
  onClose: () => void;
};

/** The draft's subject and text while a member changes them. */
const DraftForm = ({ id, edit: { subject, content }, onChange, onClose }: FormProps) => {
  const { t } = useTranslation('frontline');
  const change = useChange(orpc.conversations.mailDrafts.key());

  const save = useMutation(
    orpc.conversations.mailDrafts.update.mutationOptions({
      ...change,
      onSuccess: () => {
        change.onSuccess();
        onClose();
      },
    }),
  );

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate({ id, subject, content });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <Input
        aria-label={t('subject', 'Subject')}
        value={subject}
        maxLength={500}
        onChange={(event) => onChange({ subject: event.currentTarget.value })}
      />
      <Textarea
        aria-label={t('message', 'Message')}
        className="max-h-64 min-h-28"
        value={content}
        maxLength={10_000}
        onChange={(event) => onChange({ content: event.currentTarget.value })}
      />
      <span className="flex gap-2">
        <Button type="submit" size="sm" disabled={!content.trim() || save.isPending}>
          {t('save', 'Save')}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          {t('cancel', 'Cancel')}
        </Button>
      </span>
    </form>
  );
};

/** Send, Edit and Delete, which asks first. erxes support only reads the draft. */
const DraftActions = ({ id, onEdit }: { id: string; onEdit: () => void }) => {
  const { t } = useTranslation('frontline');
  const { confirm } = useConfirm();
  const send = useMutation(orpc.conversations.mailDrafts.send.mutationOptions(useInboxChange()));

  const remove = useMutation(
    orpc.conversations.mailDrafts.remove.mutationOptions(
      useChange(orpc.conversations.mailDrafts.key()),
    ),
  );

  const busy = send.isPending || remove.isPending;

  const askRemove = () =>
    confirm({
      message: t('mail-draft-delete', 'Delete this draft? The reply will not be sent.'),
    }).then(
      () => remove.mutate({ id }),
      () => undefined,
    );

  return (
    <span className="flex flex-wrap gap-2">
      <Button type="button" size="sm" disabled={busy} onClick={() => send.mutate({ id })}>
        <IconSend />
        {t('send', 'Send')}
      </Button>
      <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onEdit}>
        <IconPencil />
        {t('edit', 'Edit')}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => void askRemove()}
      >
        <IconTrash />
        {t('delete', 'Delete')}
      </Button>
    </span>
  );
};

const DraftCard = ({ draft }: { draft: MailDraft }) => {
  const { t } = useTranslation('frontline');
  const { value: edit, save, clear } = useDraft(draftEdits, draft.id, null);
  const { subject, content } = draft;
  const support = useIsSupport();

  return (
    <section
      aria-label={t('agent-draft', 'AI draft')}
      className="flex flex-col gap-2 rounded-md border border-dashed bg-muted/50 p-3 text-sm"
    >
      <span className="flex min-w-0 items-center gap-2">
        <IconSparkles aria-hidden className="size-4 shrink-0 text-primary" />
        <span className="shrink-0 font-medium">{t('agent-draft', 'AI draft')}</span>
        {draft.to && (
          <span className="truncate text-xs text-muted-foreground">
            {t('mail-draft-to', 'Reply to {{address}}', {
              address: [draft.to, ...draft.cc].join(', '),
            })}
          </span>
        )}
      </span>
      {edit ? (
        <DraftForm
          id={draft.id}
          edit={edit}
          onChange={(change) => save((current) => ({ ...(current ?? edit), ...change }))}
          onClose={clear}
        />
      ) : (
        <>
          <span className="font-medium break-words">
            {draft.subject || t('no-subject', '(No subject)')}
          </span>
          <p className="break-words whitespace-pre-wrap">{draft.content}</p>
          {!support && (
            <DraftActions id={draft.id} onEdit={() => save(() => ({ subject, content }))} />
          )}
        </>
      )}
    </section>
  );
};

/** The replies automations drafted to the conversation's mails, over the reply box, oldest first. */
export const MailDrafts = ({ conversationId }: { conversationId: string }) => {
  const { data: drafts = [] } = useQuery(
    orpc.conversations.mailDrafts.list.queryOptions({ input: { conversationId } }),
  );

  if (drafts.length === 0) return null;

  return (
    <div className="mx-auto flex max-h-80 w-full max-w-4xl shrink-0 flex-col gap-2 overflow-y-auto px-4 pt-2">
      {drafts.map((draft) => (
        <DraftCard key={draft.id} draft={draft} />
      ))}
    </div>
  );
};

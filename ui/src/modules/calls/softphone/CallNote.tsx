import { IconLock, IconPlus } from '@tabler/icons-react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Button, Kbd, Textarea, toast, useConfirm, useOpenRecord } from 'erxes-ui';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MemberLine } from '~/shared/Person.tsx';
import { nameOf, TicketChips } from '@/inbox/ConversationTickets.tsx';
import { TICKET_TYPE } from '~/plugin.ts';
import { TagsField } from '~/shared/Pickers.tsx';
import { choicesQuery } from '~/shared/reference.ts';
import { useSetCallTags } from '@/calls/queries.ts';
import { useSendMessage, useSetStatus } from '@/inbox/changes.ts';
import {
  conversationTags,
  messagesOptions,
  threadOf,
  useConversationSignal,
} from '@/inbox/queries.ts';

import { CallResolve, NoteHeader } from './NoteHeader.tsx';

/** The key held with Enter to save a note: ⌘ on a Mac, Ctrl elsewhere. */
const MOD_KEY = navigator.userAgent.includes('Mac') ? '⌘' : 'Ctrl';

/** Each conversation's unsaved note, so leaving the Phone page mid-call keeps it. */
const drafts = new Map<string, string>();

/** Each call's tags as the member last picked them, so a closed and reopened phone shows them. */
const pickedTags = new Map<string, string[]>();

/** A call note's section: its name above what it holds. */
const NoteSection = ({ label, children }: { label: string; children: ReactNode }) => (
  <section aria-label={label} className="flex flex-col gap-1.5">
    <span className="text-xs font-medium text-accent-foreground">{label}</span>
    {children}
  </section>
);

/**
 * The call's tags, its conversation's, saved as they are picked. The phone's call is in no list
 * the save writes into, so the picker reads what the member picked.
 */
const NoteTags = ({ callId, tagIds }: { callId: string; tagIds: string[] }) => {
  const { t } = useTranslation('frontline');
  const [picked, setPicked] = useState(() => pickedTags.get(callId) ?? tagIds);
  const save = useSetCallTags();

  return (
    <NoteSection label={t('tags', 'Tags')}>
      <TagsField
        tags={conversationTags}
        value={picked}
        onChange={(next) => {
          pickedTags.set(callId, next);
          setPicked(next);
          save.mutate({ id: callId, tagIds: next });
        }}
      />
    </NoteSection>
  );
};

/** The call's tickets, then Create ticket, drafted in core's panel; nothing without a pipeline. */
const CallTickets = ({
  conversationId,
  customerId,
  name,
}: {
  conversationId: string;
  customerId: string;
  name: string;
}) => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const pipelines = useQuery(choicesQuery).data?.pipelines ?? [];

  if (pipelines.length === 0) return null;

  return (
    <NoteSection label={t('tickets', 'Tickets')}>
      <div className="flex flex-wrap items-center gap-1">
        <TicketChips conversationId={conversationId} />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => openNew(TICKET_TYPE, { conversationId, customerId, name })}
        >
          <IconPlus />
          {t('create-ticket', 'Create ticket')}
        </Button>
      </div>
    </NoteSection>
  );
};

type Note = { conversationId: string; content: string; internal: true };

/**
 * How a call note ends. Resolve saves the text written, resolves the conversation and closes the
 * note, stopping at a refusal with the text kept; closing with unsaved text asks first.
 */
const useNoteEnd = (note: Note, save: (after?: () => void) => void, onClose: () => void) => {
  const { t } = useTranslation('frontline');
  const { confirm } = useConfirm();
  const setStatus = useSetStatus();

  const resolveConversation = () =>
    setStatus.mutate({ ids: [note.conversationId], status: 'resolved' }, { onSuccess: onClose });

  return {
    resolving: setStatus.isPending,
    resolve: () => (note.content ? save(resolveConversation) : resolveConversation()),
    close: () => {
      if (!note.content) {
        onClose();

        return;
      }

      void confirm({
        message: t('discard-call-note', 'Discard the note you wrote?'),
        options: { okLabel: t('discard', 'Discard'), variants: { ok: 'destructive' } },
      }).then(() => {
        drafts.delete(note.conversationId);

        return onClose();
      });
    },
  };
};

/** The note's text box, saved by Save or ⌘ / Ctrl and Enter, which submit its form. */
const NoteText = ({
  content,
  saving,
  onChange,
}: {
  content: string;
  saving: boolean;
  onChange: (next: string) => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <NoteSection label={t('call-note', 'Call note')}>
      <span className="flex items-center gap-1 text-xs text-warning-text">
        <IconLock className="size-3" />
        {t('note-hint', 'Only your team sees notes.')}
      </span>
      <Textarea
        disabled={saving}
        value={content}
        rows={4}
        aria-label={t('call-note', 'Call note')}
        placeholder={t('call-note-placeholder', 'What the caller needs')}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <div className="flex items-center justify-end gap-2">
        <span className="text-xs text-muted-foreground">
          <Kbd>{MOD_KEY}</Kbd> <Kbd>Enter</Kbd>
        </span>
        <Button type="submit" variant="secondary" size="sm" disabled={!content.trim() || saving}>
          {t('save-note', 'Save note')}
        </Button>
      </div>
    </NoteSection>
  );
};

/**
 * Each call owns one inbox conversation. Read its notes from the same cache as the thread; `none`
 * is what shows while it has none.
 */
export const SavedNotes = ({
  conversationId,
  none,
}: {
  conversationId: string;
  none?: ReactNode;
}) => {
  const { t } = useTranslation('frontline');
  useConversationSignal(conversationId);
  const query = useInfiniteQuery({ ...messagesOptions(conversationId), retry: false });
  const notes = threadOf(query.data).filter((row) => row.internal);

  return (
    <>
      {query.hasNextPage && (
        <Button type="button" variant="ghost" size="sm" onClick={() => void query.fetchNextPage()}>
          {t('load-more', 'Load more')}
        </Button>
      )}
      {query.isSuccess && !query.hasNextPage && notes.length === 0 && none}
      {notes.map((row) => (
        <div
          key={row.id}
          className="rounded border border-warning/40 bg-warning/10 p-3 text-sm whitespace-pre-wrap wrap-anywhere"
        >
          {row.userId && <MemberLine id={row.userId} size="sm" />}
          {row.content || row.attachments.map((file) => file.name).join(', ')}
        </div>
      ))}
    </>
  );
};

/**
 * An internal note on the call's conversation, named by its caller, while the call lasts and
 * after it, until the member closes it, with the call's tags, its tickets and a new one named from
 * the note. ⌘ or Ctrl and Enter saves it. Resolve ends the work in one step: it saves the note
 * written, resolves the conversation and closes the note. Closing a note with unsaved text asks
 * first.
 */
export const CallNote = ({
  callId,
  tagIds,
  conversationId,
  customerId,
  customerPhone,
  caller,
  onClose,
}: {
  callId: string;
  tagIds: string[];
  conversationId: string;
  customerId: string;
  customerPhone: string;
  caller: string | null;
  onClose: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const [content, setContent] = useState(() => drafts.get(conversationId) ?? '');

  const write = (next: string) => {
    drafts.set(conversationId, next);
    setContent(next);
  };

  const send = useSendMessage();
  const note: Note = { conversationId, content: content.trim(), internal: true };

  const save = (after?: () => void) => {
    if (!note.content || send.isPending) return;
    send.mutate(note, {
      onSuccess: () => {
        drafts.delete(conversationId);
        setContent('');
        toast({ title: t('note-saved', 'Note saved on the call') });
        after?.();
      },
    });
  };

  const { resolve, resolving, close } = useNoteEnd(note, save, onClose);

  return (
    <form className="flex flex-col gap-4" action={() => save()}>
      <NoteHeader
        conversationId={conversationId}
        customerId={customerId}
        customerPhone={customerPhone}
        caller={caller}
        resolve={
          <CallResolve
            conversationId={conversationId}
            onResolve={resolve}
            pending={send.isPending || resolving}
          />
        }
        onClose={close}
      />
      <SavedNotes conversationId={conversationId} />
      <NoteText content={content} saving={send.isPending} onChange={write} />
      <NoteTags callId={callId} tagIds={tagIds} />
      <CallTickets
        conversationId={conversationId}
        customerId={customerId}
        name={nameOf(content) || t('call-from', 'Call from {{number}}', { number: customerPhone })}
      />
    </form>
  );
};

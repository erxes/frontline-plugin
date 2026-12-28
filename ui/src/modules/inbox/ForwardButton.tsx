import { IconMailForward } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, EntityPicker, Input, Popover, toast } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDebounce } from 'use-debounce';
import { orpc } from '~/orpc.ts';
import { usePageCustomers } from '~/shared/customers.ts';
import { KindIcon, takesNotesOnly } from '~/shared/kinds.tsx';
import { useCan } from '~/shared/permissions.ts';
import { SEARCH_PAUSE_MS } from '~/shared/Pickers.tsx';
import { useIsSupport } from '~/shared/support.ts';
import { useMessageChange } from './changes.ts';
import { useConversationName } from './ConversationIdentity.tsx';
import { type Conversation, type Message, useConversation } from './queries.ts';

type Customers = ReturnType<typeof usePageCustomers>;

/** A conversation to forward to: where it came from, whose it is and what was last said. */
const Target = ({
  conversation,
  customers,
}: {
  conversation: Conversation;
  customers: Customers;
}) => {
  const name = useConversationName(conversation, customers.get(conversation.customerId));

  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <KindIcon kind={conversation.kind} className="size-4 shrink-0" />
      <span className="max-w-1/2 shrink-0 truncate">{name}</span>
      <span className="truncate text-xs text-muted-foreground">{conversation.content}</span>
    </span>
  );
};

/**
 * The conversations the member may forward to: the latest open ones, or those the search finds.
 * Without the main inbox they are the channel's.
 */
const useTargets = (source: Conversation, search: string) => {
  const can = useCan();

  const { data, isPending, error } = useQuery(
    orpc.conversations.list.queryOptions({
      input: {
        search: search || undefined,
        channelId: can('inboxAll') ? undefined : source.channelId,
      },
    }),
  );

  const targets = (data?.conversations ?? []).filter(
    ({ id, kind }) => id !== source.id && !takesNotesOnly(kind),
  );

  const customers = usePageCustomers([targets.map(({ customerId }) => customerId)]);

  return { targets, customers, isPending, error };
};

/** Picks the conversation and takes the note, then sends. */
const ForwardForm = ({
  message,
  source,
  onDone,
}: {
  message: Message;
  source: Conversation;
  onDone: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const [search, setSearch] = useState('');
  const [asked] = useDebounce(search, SEARCH_PAUSE_MS);
  const [picked, setPicked] = useState<string[]>([]);
  // Held here, as the form's own copy would empty when a send fails.
  const [note, setNote] = useState('');
  const { targets, customers, isPending, error } = useTargets(source, asked);
  const change = useMessageChange();

  const forward = useMutation(
    orpc.conversations.messages.forward.mutationOptions({
      ...change,
      onSuccess: () => {
        change.onSuccess();
        toast({ title: t('message-forwarded', 'Message forwarded') });
        onDone();
      },
    }),
  );

  // A search can hide the one picked, and then nothing is.
  const conversationId = targets.find(({ id }) => picked.includes(id))?.id;

  return (
    <form
      className="flex flex-col gap-2"
      action={() => {
        if (conversationId) forward.mutate({ id: message.id, conversationId, note });
      }}
    >
      <EntityPicker
        items={targets}
        itemKey={({ id, content }) => ({ id, label: content })}
        renderItem={(conversation) => <Target conversation={conversation} customers={customers} />}
        value={picked}
        onValueChange={setPicked}
        keepOrder
        loading={isPending}
        error={error}
        onSearchChange={setSearch}
        searchPlaceholder={t('search-conversations', 'Search conversations')}
      />
      <Input
        value={note}
        onChange={(event) => setNote(event.target.value)}
        maxLength={2000}
        aria-label={t('forward-note', 'Note')}
        placeholder={t('forward-note-placeholder', 'Add a note (optional)')}
      />
      <Button type="submit" size="sm" disabled={!conversationId || forward.isPending}>
        <IconMailForward />
        {t('forward', 'Forward')}
      </Button>
    </form>
  );
};

/**
 * Forwards the message to another conversation, from the tools beside its bubble. A note stays
 * with the team, a form's answers and a post's comments have no Forward, and an email has its own.
 */
export const ForwardButton = ({ message }: { message: Message }) => {
  const { t } = useTranslation('frontline');
  const [open, setOpen] = useState(false);
  const source = useConversation(message.conversationId).data;
  const support = useIsSupport();

  if (
    !source ||
    support ||
    message.internal ||
    ['mail', 'form', 'facebook-post'].includes(source.kind) ||
    (!message.content && message.attachments.length === 0)
  )
    return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="size-6 opacity-0 group-hover:opacity-100 focus:opacity-100 data-popup-open:opacity-100"
            aria-label={t('forward-message', 'Forward message')}
          />
        }
      >
        <IconMailForward />
      </Popover.Trigger>
      <Popover.Content
        align="end"
        className="w-96"
        aria-label={t('forward-message', 'Forward message')}
      >
        <ForwardForm message={message} source={source} onDone={() => setOpen(false)} />
      </Popover.Content>
    </Popover>
  );
};

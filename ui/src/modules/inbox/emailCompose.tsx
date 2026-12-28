import { IconPencil } from '@tabler/icons-react';
import { Button } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIsSupport } from '~/shared/support.ts';
import type { useSendMessage } from './changes.ts';
import { EmailReplyCard } from './EmailReplyCard.tsx';
import { type EmailComposeMode, useUnsentMail } from './mailDrafts.ts';
import type { Conversation, Message } from './queries.ts';

type Card = { messageId: string; mode: EmailComposeMode };

/**
 * The email with a Reply or Forward card open under it: the one the member picked, else their
 * newest unsent one, so a mail left half-written is open again when they come back.
 */
export const useEmailCompose = (
  conversation: Conversation,
  send: ReturnType<typeof useSendMessage>,
) => {
  const [picked, setPicked] = useState<(Card & { reveal: boolean }) | null>(null);
  const unsent = useUnsentMail(conversation.id);
  const active = picked ?? unsent;
  const support = useIsSupport();

  const actionOf = (message: Message) =>
    !support && conversation.kind === 'mail' && !message.internal
      ? (mode: EmailComposeMode) => setPicked({ messageId: message.id, mode, reveal: true })
      : undefined;

  const cardOf = (message: Message) =>
    active?.messageId === message.id ? (
      <EmailReplyCard
        key={`${message.id}:${active.mode}`}
        mode={active.mode}
        conversation={conversation}
        message={message}
        send={send}
        // One the thread opened by itself stays where it is as the reader scrolls past it.
        reveal={picked?.reveal ?? false}
        // Emptied, it is no draft, but the member is still in it.
        onEdit={() => {
          if (!picked) setPicked({ ...active, reveal: false });
        }}
        onClose={() => setPicked(null)}
      />
    ) : undefined;

  return { actionOf, cardOf, unsent: picked ? null : unsent };
};

/** Over the thread, a way to the mail the member left unsent in it, wherever its message is. */
export const UnsentMailBar = ({
  unsent,
  onJump,
}: {
  unsent: Card | null;
  onJump: (message: Pick<Message, 'id' | 'createdAt'>) => void;
}) => {
  const { t } = useTranslation('frontline');

  if (!unsent) return null;

  return (
    <div className="flex items-center gap-2 border-b bg-muted px-4 py-1 text-xs">
      <IconPencil className="size-3 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {t('unsent-mail', 'You have an unsent mail in this conversation')}
      </span>
      {/* It is among the messages loaded or before them, so the thread looks back from there. */}
      <Button
        variant="ghost"
        size="xs"
        onClick={() => onJump({ id: unsent.messageId, createdAt: new Date(0) })}
      >
        {t('go-to-draft', 'Go to draft')}
      </Button>
    </div>
  );
};

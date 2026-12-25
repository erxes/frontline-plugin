import { IconArrowBackUp, IconSend } from '@tabler/icons-react';
import { Button } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ContactChip } from '~/shared/Person.tsx';
import { useIsSupport } from '~/shared/support.ts';
import type { useSendMessage } from './changes.ts';
import { Composer } from './Composer.tsx';
import { ModeBar, type Mode } from './ComposerBars.tsx';
import { useCommentTarget } from './composerDraft.ts';
import { cardLook, focusComposer } from './ComposerEditor.tsx';
import { PrivateMessage, PrivateOutcome } from './PrivateMessage.tsx';
import type { Conversation, Message } from './queries.ts';

const isComment = (message: Message) =>
  Boolean(message.customerId && !message.internal && message.externalId);

export const CommentActions = ({ message }: { message: Message }) => {
  const { t } = useTranslation('frontline');
  const { save } = useCommentTarget(message.conversationId);
  const support = useIsSupport();

  const choose = (mode: Mode) => {
    save(() => ({ id: message.id, mode }));
    focusComposer();
  };

  if (!isComment(message)) return null;

  if (support) return <PrivateOutcome comment={message} />;

  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button size="xs" variant="ghost" onClick={() => choose('reply')}>
        <IconArrowBackUp />
        {t('public-reply', 'Public reply')}
      </Button>
      {message.privateStatus !== 'sent' && (
        <Button size="xs" variant="ghost" onClick={() => choose('private')}>
          <IconSend />
          {t('reply-privately', 'Reply privately')}
        </Button>
      )}
      <PrivateOutcome comment={message} />
    </div>
  );
};

/** Hold the initial target while new messages arrive. Never substitute a different comment. */
export const CommentComposer = ({
  conversation,
  messages,
  send,
}: {
  conversation: Conversation;
  messages: Message[];
  send: ReturnType<typeof useSendMessage>;
}) => {
  const { t } = useTranslation('frontline');
  const { value, save } = useCommentTarget(conversation.id);
  const support = useIsSupport();
  const [initial, setInitial] = useState(() => messages.findLast(isComment)?.id);
  const id = value?.id ?? initial ?? messages.findLast(isComment)?.id;

  if (!initial && id) setInitial(id);
  const comment = messages.find((row) => row.id === id && isComment(row));
  const mode = support ? 'note' : (value?.mode ?? 'reply');
  const note = mode === 'note';

  if (!comment || !comment.externalId || !comment.customerId)
    return (
      <p className="p-3 text-sm text-muted-foreground">
        {t('choose-comment', 'Select a customer comment to reply.')}
      </p>
    );

  const select = (next: Mode) => {
    save(() => ({ id: comment.id, mode: next }));
    focusComposer();
  };

  const audience =
    conversation.kind === 'instagram'
      ? t('only-instagram', 'Only this person on Instagram')
      : t('only-messenger', 'Only this person on Messenger');

  return (
    <div className="mx-auto w-full max-w-4xl shrink-0 px-4 pt-2 pb-4">
      <div className={cardLook(note)}>
        <ModeBar mode={mode} notesOnly={support} comment onChange={select} />
        <div className="mx-3 mt-2 flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <ContactChip contentId={comment.customerId} />
          <span className="min-w-16 flex-1 truncate text-muted-foreground">
            {comment.content || t('a-file', 'A file')}
          </span>
          {!note && (
            <span className="font-medium">
              {mode === 'private'
                ? audience
                : t('public-on-post', 'Everyone who can see this post')}
            </span>
          )}
        </div>
        {mode === 'private' ? (
          <PrivateMessage key={comment.id} comment={comment} commentId={comment.externalId} />
        ) : (
          <Composer
            key={comment.id}
            conversation={conversation}
            send={send}
            comment={{
              id: comment.id,
              note,
              switchTab: (toNote) => select(toNote ? 'note' : 'reply'),
            }}
          />
        )}
      </div>
    </div>
  );
};

import { IconAlertTriangle, IconSparkles } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge, Button, useConfirm } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { useChange } from '~/shared/hooks.ts';
import type { Conversation } from './queries.ts';

type Use = {
  /** Whether the member wrote a reply already, which the draft would replace. */
  written: boolean;
  onUse: (content: string) => void;
  /** Once Send now sent the draft, with the text it sent. */
  onSent: (content: string) => void;
};

/** Use draft, after asking before it replaces what the member wrote; Send now; Dismiss. */
const DraftActions = ({
  id,
  content,
  written,
  onUse,
  onSent,
}: Use & {
  id: string;
  content: string;
}) => {
  const { t } = useTranslation('frontline');
  const { confirm } = useConfirm();
  const change = useChange(orpc.conversations.key());

  // The refetch after a send drops the draft and this bar, so `onSent` rides on the mutation.
  const send = useMutation(
    orpc.conversations.sendAgentDraft.mutationOptions({
      ...change,
      onSuccess: () => {
        onSent(content);

        return change.onSuccess();
      },
    }),
  );

  const dismiss = useMutation(orpc.conversations.dismissAgentDraft.mutationOptions(change));
  const busy = send.isPending || dismiss.isPending;

  // The draft goes in the editor at once when it is empty, else once the member agrees.
  const putDraft = async () => {
    const replace = written
      ? await confirm({
          message: t('agent-draft-replace', 'Replace your reply with the draft?'),
        }).then(
          () => true,
          () => false,
        )
      : true;

    if (replace) onUse(content);
  };

  return (
    <span className="flex flex-wrap gap-2">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={!content}
        onClick={() => void putDraft()}
      >
        {t('agent-draft-use', 'Use draft')}
      </Button>
      <Button type="button" size="sm" disabled={busy} onClick={() => send.mutate({ id })}>
        {t('agent-draft-send', 'Send now')}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => dismiss.mutate({ id })}
      >
        {t('agent-draft-dismiss', 'Dismiss')}
      </Button>
    </span>
  );
};

/**
 * What the conversation's shadow agent would answer, over the reply: Use draft puts its text in
 * the editor for the member to change and send, Send now sends it as the agent's answer with the
 * cards it showed, and Dismiss drops it. Nothing while there is no draft or the note tab is open.
 */
export const AgentDraftBar = ({
  conversation,
  shown,
  written,
  onUse,
  onSent,
}: Use & { conversation: Conversation; shown: boolean }) => {
  const { t } = useTranslation('frontline');
  const { id } = conversation;

  const draft = useQuery(
    orpc.conversations.agentDraft.queryOptions({
      input: { id },
      enabled: shown && Boolean(conversation.agentId),
    }),
  ).data;

  if (!shown || !draft) return null;

  return (
    <section
      aria-label={t('agent-draft', 'AI draft')}
      className="mx-3 mt-2 flex flex-col gap-2 rounded-md border border-dashed bg-muted/50 p-2 text-sm"
    >
      <span className="flex items-center gap-2 font-medium">
        <IconSparkles aria-hidden className="size-4 text-primary" />
        {t('agent-draft', 'AI draft')}
        {draft.blocks.length > 0 && (
          <Badge variant="secondary" size="sm">
            {t('agent-draft-cards', {
              defaultValue_one: '{{count}} card',
              defaultValue_other: '{{count}} cards',
              count: draft.blocks.length,
            })}
          </Badge>
        )}
      </span>
      {draft.content && (
        <p className="line-clamp-3 whitespace-pre-wrap text-muted-foreground">{draft.content}</p>
      )}
      {draft.handedOffReason && (
        <p className="flex items-center gap-1 text-xs text-warning-text">
          <IconAlertTriangle aria-hidden className="size-3.5 shrink-0" />
          {t('agent-draft-hand-off', 'It would hand this to a person: {{reason}}', {
            reason: draft.handedOffReason,
          })}
        </p>
      )}
      <DraftActions
        id={id}
        content={draft.content}
        written={written}
        onUse={onUse}
        onSent={onSent}
      />
    </section>
  );
};

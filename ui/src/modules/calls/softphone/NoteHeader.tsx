import { IconCheck, IconExternalLink, IconRefresh, IconX } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Button, useOpenRecord } from 'erxes-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { CONVERSATION_TYPE } from '~/plugin.ts';
import { PersonAvatar } from '~/shared/Person.tsx';
import { useSetStatus } from '@/inbox/changes.ts';
import { conversationOptions } from '@/inbox/queries.ts';

/**
 * Resolve in a call note's header, or Reopen once the conversation is resolved, as the inbox's
 * header has them; the inbox shows the change at once. Nothing until the conversation loads.
 */
export const CallResolve = ({
  conversationId,
  onResolve,
  pending,
}: {
  conversationId: string;
  onResolve: () => void;
  pending: boolean;
}) => {
  const { t } = useTranslation('frontline');
  const conversation = useQuery(conversationOptions(conversationId)).data;
  const reopen = useSetStatus();

  if (!conversation) return null;

  return conversation.status === 'resolved' ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={reopen.isPending}
      onClick={() => reopen.mutate({ ids: [conversationId], status: 'open' })}
    >
      <IconRefresh />
      {t('reopen', 'Reopen')}
    </Button>
  ) : (
    <Button type="button" variant="outline" size="sm" disabled={pending} onClick={onResolve}>
      <IconCheck />
      {t('resolve', 'Resolve')}
    </Button>
  );
};

/**
 * A call note's title: who is calling, with their avatar and by name when core has one, which
 * opens the customer in core's side panel, and their number and how many calls with them the
 * member knows of, this one too. A new call leaves the last one's note open, so it names its
 * call. Then resolve its conversation, open it, or close the note.
 */
export const NoteHeader = ({
  conversationId,
  customerId,
  customerPhone,
  caller,
  resolve,
  onClose,
}: {
  conversationId: string;
  customerId: string;
  customerPhone: string;
  caller: string | null;
  resolve: ReactNode;
  onClose: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const { open } = useOpenRecord();
  const who = caller ?? customerPhone;

  const calls = useQuery({
    ...orpc.calls.phone.caller.queryOptions({ input: { customerId } }),
    retry: false,
  }).data?.calls;

  const callCount =
    calls === 1
      ? t('first-call', 'First call')
      : calls && t('call-count', '{{count}} calls', { count: calls });

  return (
    <div className="flex items-start justify-between gap-2">
      <span className="flex min-w-0 items-center gap-3">
        <PersonAvatar name={who} size="lg" />
        <span className="flex min-w-0 flex-col items-start">
          <button
            type="button"
            data-panel-inline=""
            title={who}
            onClick={() => open({ contentType: 'core:customer', contentId: customerId })}
            className="max-w-full min-w-0 truncate rounded-sm text-left text-sm font-semibold tabular-nums hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {who}
          </button>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {[caller && customerPhone, callCount].filter(Boolean).join(' · ')}
          </span>
        </span>
      </span>
      <div className="flex shrink-0 items-center gap-1">
        {resolve}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('open-conversation', 'Open the conversation')}
          onClick={() => open({ contentType: CONVERSATION_TYPE, contentId: conversationId })}
        >
          <IconExternalLink />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('close-note', 'Close the note')}
          onClick={onClose}
        >
          <IconX />
        </Button>
      </div>
    </div>
  );
};

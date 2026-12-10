import { IconNote, IconPhoneIncoming, IconVolumeOff } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { addPluginStyles, Button } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { type Call, useCallProRinging } from '@/calls/queries.ts';
import { orpc } from '~/orpc.ts';
import { conversationPath, PLUGIN } from '~/plugin.ts';
import { CallerContext } from './CallerContext.tsx';
import { CallNotes } from './CallNotes.tsx';
import type { NotedCall } from './current.ts';
import { useRingtone } from './ringtone.ts';
import css from './styles.css?inline';

// The card shows on pages the plugin's stylesheet never loads on.
addPluginStyles(`${PLUGIN}:softphone`, css);

/** The ringing call's card: who, what they rang about before, and what the member does. */
const RingCard = ({
  call,
  caller,
  onNote,
  onSilence,
}: {
  call: Call;
  caller: string | null;
  onNote: () => void;
  onSilence: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();

  return (
    <section
      aria-label={t('incoming-call', 'Incoming call')}
      className="flex w-72 flex-col gap-3 rounded-lg border bg-background p-3 shadow-lg"
    >
      <div className="flex items-center gap-3">
        <span className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary">
          <IconPhoneIncoming className="size-5" />
        </span>
        <div className="min-w-0">
          <div className="truncate font-semibold tabular-nums">{caller ?? call.customerPhone}</div>
          <div className="truncate text-sm text-muted-foreground tabular-nums">
            {caller && `${call.customerPhone} · `}
            {t('callpro-ringing', 'CallPro · {{line}}', { line: call.accountName })}
          </div>
        </div>
      </div>
      <CallerContext call={call} />
      <div className="flex gap-2">
        <Button className="flex-1" onClick={onNote}>
          <IconNote />
          {t('call-note', 'Call note')}
        </Button>
        <Button
          variant="outline"
          className="flex-1"
          onClick={() => {
            onSilence();
            void navigate(conversationPath(call.conversationId));
          }}
        >
          {t('open', 'Open')}
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label={t('silence', 'Silence')}
          onClick={onSilence}
        >
          <IconVolumeOff />
        </Button>
      </div>
    </section>
  );
};

/**
 * Rings for the CallPro calls ringing in the member's channels, which ring no softphone: the
 * newest as a card over any page, by the caller's name when core has one, with how often they
 * rang unanswered and their open tickets, until CallPro posts how it ended or the member silences
 * it. The member answers on the CallPro phone; Call note opens the call's note, with its tags and
 * tickets, as the softphone keeps one, until they close it. Open shows its conversation.
 */
export const CallProRing = () => {
  const [silenced, setSilenced] = useState<string[]>([]);
  const [notes, setNotes] = useState<NotedCall[]>([]);
  const call = useCallProRinging()?.find(({ id }) => !silenced.includes(id));

  // Core's name for the caller; null while it loads, or for a caller known only by number.
  const caller =
    useQuery({
      ...orpc.calls.phone.caller.queryOptions({ input: { customerId: call?.customerId ?? '' } }),
      enabled: call !== undefined,
      retry: false,
    }).data?.name ?? null;

  useRingtone(Boolean(call));

  const silence = (id: string) => setSilenced((ids) => [...ids, id]);

  return (
    <>
      {call && (
        <RingCard
          call={call}
          caller={caller}
          onSilence={() => silence(call.id)}
          onNote={() => {
            silence(call.id);
            setNotes((list) => [{ call, caller }, ...list.filter((n) => n.call.id !== call.id)]);
          }}
        />
      )}
      {notes.length > 0 && (
        <CallNotes
          notes={notes}
          onClose={(id) => setNotes((list) => list.filter((note) => note.call.id !== id))}
        />
      )}
    </>
  );
};

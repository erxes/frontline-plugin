import { IconPhoneIncoming, IconVolumeOff } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { addPluginStyles, Button } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useCallProRinging } from '@/calls/queries.ts';
import { orpc } from '~/orpc.ts';
import { conversationPath, PLUGIN } from '~/plugin.ts';
import { useRingtone } from './ringtone.ts';
import css from './styles.css?inline';

// The card shows on pages the plugin's stylesheet never loads on.
addPluginStyles(`${PLUGIN}:softphone`, css);

/**
 * Rings for the CallPro calls ringing in the member's channels, which ring no softphone: the
 * newest as a card over any page, by the caller's name when core has one, until CallPro posts
 * how it ended or the member silences it. Opening it shows its conversation. The member answers
 * on the CallPro phone.
 */
export const CallProRing = () => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const [silenced, setSilenced] = useState<string[]>([]);
  const call = useCallProRinging()?.find(({ id }) => !silenced.includes(id));

  // Core's name for the caller; null while it loads, or for a caller known only by number.
  const caller =
    useQuery({
      ...orpc.calls.phone.caller.queryOptions({ input: { customerId: call?.customerId ?? '' } }),
      enabled: call !== undefined,
      retry: false,
    }).data?.name ?? null;

  useRingtone(Boolean(call));

  if (!call) return null;

  const silence = () => setSilenced((ids) => [...ids, call.id]);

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
      <div className="flex gap-2">
        <Button
          className="flex-1"
          onClick={() => {
            silence();
            void navigate(conversationPath(call.conversationId));
          }}
        >
          {t('open', 'Open')}
        </Button>
        <Button variant="outline" className="flex-1" onClick={silence}>
          <IconVolumeOff />
          {t('silence', 'Silence')}
        </Button>
      </div>
    </section>
  );
};

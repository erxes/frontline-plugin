import { IconChevronRight, IconPhone } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Button, PanelSection, useFormat, useOpenRecord } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { CALL_ICONS, CallPreview } from '@/calls/CallFields.tsx';
import { RecordingPlayer } from '@/calls/RecordingPlayer.tsx';
import { SharedCustomers } from '@/calls/SharedCustomers.tsx';
import { CallBack } from '@/calls/softphone/DialPad.tsx';
import { durationText, useCallsSignal } from '@/calls/queries.ts';
import { orpc } from '~/orpc.ts';
import { CALL_TYPE } from '~/plugin.ts';
import { InfoRow } from '~/shared/Panel.tsx';
import type { Conversation } from './queries.ts';

/** A call conversation's call; none for any other kind, or for a member who may not see calls. */
const useConversationCall = (conversation: Conversation) => {
  useCallsSignal();

  return useQuery({
    ...orpc.calls.get.queryOptions({ input: { conversationId: conversation.id } }),
    enabled: conversation.callStatus !== null,
    retry: false,
  }).data;
};

/**
 * A call conversation's call above its thread, as the old inbox showed it under the call: which
 * way it went and how it ended, when and for how long, the recording of a call talked on, and
 * Call back on the line it came in on. Open the call shows the rest in core's side panel. A member
 * who may not see calls gets nothing.
 */
export const CallCard = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const { open } = useOpenRecord();
  const call = useConversationCall(conversation);

  if (!call) return null;

  const duration = durationText(call.durationSec);

  return (
    <section
      aria-label={t('call', 'Call')}
      className="mx-4 mt-3 flex shrink-0 flex-col gap-2 rounded-lg border bg-card p-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex min-w-40 flex-1 items-center gap-3">
          <CallPreview direction={call.direction} status={call.status} />
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {format.dateTime(call.startedAt)}
            {duration && ` · ${duration}`}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1">
          <CallBack callback={call} />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => open({ contentType: CALL_TYPE, contentId: call.id })}
          >
            {t('open-call', 'Open the call')}
            <IconChevronRight />
          </Button>
        </span>
      </div>
      {call.status === 'answered' && <RecordingPlayer call={call} />}
    </section>
  );
};

/**
 * A call conversation's call in its side panel: its status and length, the recording to listen
 * to, the call's own panel for the rest, and who of the customers sharing the number it is with.
 */
export const ConversationCallSection = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const { open } = useOpenRecord();
  const call = useConversationCall(conversation);

  if (!call) return null;

  return (
    <>
      <PanelSection title={t('call', 'Call')} icon={IconPhone}>
        <InfoRow icon={CALL_ICONS.status} label={t('status', 'Status')}>
          <CallPreview direction={call.direction} status={call.status} />
        </InfoRow>
        <InfoRow icon={CALL_ICONS.startedAt} label={t('started-at', 'Started at')}>
          {format.dateTime(call.startedAt)}
        </InfoRow>
        {call.durationSec !== null && (
          <InfoRow icon={CALL_ICONS.durationSec} label={t('duration', 'Duration')}>
            <span className="tabular-nums">{durationText(call.durationSec)}</span>
          </InfoRow>
        )}
        <RecordingPlayer call={call} />
        <button
          type="button"
          onClick={() => open({ contentType: CALL_TYPE, contentId: call.id })}
          className="flex h-8 w-full items-center justify-between rounded px-2 text-xs hover:bg-accent"
        >
          <span>{t('open-call', 'Open the call')}</span>
          <IconChevronRight className="size-4 text-muted-foreground" />
        </button>
      </PanelSection>
      <SharedCustomers call={call} />
    </>
  );
};

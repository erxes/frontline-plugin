import { IconCalendarCheck, IconCalendarX, IconDots, IconDownload } from '@tabler/icons-react';
import {
  Button,
  PanelField,
  PanelSection,
  Skeleton,
  toast,
  type TRecordSlotProps,
  useFormat,
  RecordFacts,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { conversationPath } from '~/plugin.ts';
import { ActionsMenu } from '~/shared/Records.tsx';
import { CALL_ICONS, CallStatus, CallTags, queueLabel, useDirectionNames } from './CallFields.tsx';
import { SavedNotes } from './softphone/CallNote.tsx';
import { useCan } from '~/shared/permissions.ts';
import { RecordingPlayer } from './RecordingPlayer.tsx';
import { SharedCustomers } from './SharedCustomers.tsx';
import { type Call, durationText, useCall, useFetchRecording } from './queries.ts';
import { InfoRow, PanelSkeleton, PanelError, PageLink, PanelNote } from '~/shared/Panel.tsx';
import { ContactChip, MemberChip } from '~/shared/Person.tsx';

/** The panel header's title: who called, or who was called. */
export const CallTitle = ({ contentId }: TRecordSlotProps) => {
  const call = useCall(contentId);

  if (call.isPending) return <Skeleton className="h-5 w-32" />;

  return call.data?.customerPhone ?? call.error?.message;
};

/** Under the title: how the call ended, and the customer it is with. */
export const CallSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { data: call } = useCall(contentId);

  if (!call) return null;

  return (
    <>
      <CallStatus {...call} />
      <ContactChip contentId={call.customerId} placeholder={call.customerPhone} />
    </>
  );
};

/** When it was, how long it lasted and which way it went. */
export const CallSummary = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const directions = useDirectionNames();
  const { data: call } = useCall(contentId);

  if (!call) return null;

  const duration = durationText(call.durationSec);

  return (
    <RecordFacts
      facts={[
        { label: t('direction', 'Direction'), value: directions[call.direction] },
        { label: t('started-at', 'Started at'), value: format.dateTime(call.startedAt) },
        ...(duration ? [{ label: t('duration', 'Duration'), value: duration }] : []),
      ]}
    />
  );
};

/** The header's menu: ask the PBX again for an answered call's recording. */
export const CallActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const call = useCall(contentId).data;
  const fetch = useFetchRecording();

  if (call?.provider !== 'call' || call.status !== 'answered' || call.recording) return null;

  return (
    <ActionsMenu
      trigger={
        <Button variant="ghost" size="icon" aria-label={t('call-menu', 'Call actions')}>
          <IconDots />
        </Button>
      }
      actions={[
        {
          value: 'fetch-recording',
          icon: <IconDownload />,
          label: t('fetch-recording', 'Fetch recording'),
          onSelect: () =>
            fetch.mutate(
              { id: contentId },
              {
                onSuccess: () =>
                  toast({ title: t('recording-requested', 'Asked the PBX for the recording') }),
              },
            ),
        },
      ]}
    />
  );
};

const Fields = ({ call }: { call: Call }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const queue = queueLabel(call);

  return (
    <PanelSection title={t('call', 'Call')}>
      <InfoRow icon={CALL_ICONS.number} label={t('line', 'Line')}>
        {call.number}
      </InfoRow>
      <InfoRow icon={CALL_ICONS.queue} label={t('queue', 'Queue')} empty={!queue}>
        {queue}
      </InfoRow>
      <InfoRow
        icon={CALL_ICONS.extension}
        label={t('extension', 'Extension')}
        empty={!call.extension}
      >
        {call.extension}
      </InfoRow>
      <InfoRow
        icon={CALL_ICONS.answeredBy}
        label={t('answered-by', 'Answered by')}
        empty={!call.answeredBy}
      >
        <MemberChip id={call.answeredBy} />
      </InfoRow>
      <InfoRow
        icon={IconCalendarCheck}
        label={t('answered-at', 'Answered at')}
        empty={!call.answeredAt}
      >
        {call.answeredAt && format.dateTime(call.answeredAt)}
      </InfoRow>
      <InfoRow icon={IconCalendarX} label={t('ended-at', 'Ended at')} empty={!call.endedAt}>
        {call.endedAt && format.dateTime(call.endedAt)}
      </InfoRow>
      <PanelField icon={CALL_ICONS.tagIds} label={t('tags', 'Tags')}>
        <CallTags call={call} />
      </PanelField>
      <PageLink
        to={conversationPath(call.conversationId)}
        label={t('open-in-inbox', 'Open in inbox')}
      />
    </PanelSection>
  );
};

/** The Detail tab: the recording, the team's notes, who the call is with and its other fields. */
export const CallDetail = ({ contentId }: TRecordSlotProps) => {
  const call = useCall(contentId);
  const { t } = useTranslation('frontline');
  const can = useCan();

  if (call.isPending) return <PanelSkeleton />;

  if (call.isError) return <PanelError>{call.error.message}</PanelError>;

  return (
    <>
      <PanelSection title={t('recording', 'Recording')}>
        <RecordingPlayer call={call.data} />
      </PanelSection>
      {can('inboxView') && (
        <PanelSection title={t('call-notes', 'Call notes')}>
          <SavedNotes
            conversationId={call.data.conversationId}
            none={<PanelNote>{t('none-yet', 'None yet')}</PanelNote>}
          />
        </PanelSection>
      )}
      <SharedCustomers call={call.data} />
      <Fields call={call.data} />
    </>
  );
};

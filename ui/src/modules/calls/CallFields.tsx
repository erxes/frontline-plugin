import {
  IconArrowsExchange,
  IconCalendarBolt,
  IconClock,
  IconHash,
  IconPhone,
  IconPhoneCall,
  IconPhoneIncoming,
  IconPhoneOutgoing,
  IconPhoneX,
  IconProgressCheck,
  IconTag,
  IconUser,
  IconUsersGroup,
} from '@tabler/icons-react';
import { Badge, type BadgeProps, cn, type TListFilterField } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { conversationTags } from '@/inbox/queries.ts';
import { type Call, useQueues, useSetCallTags } from './queries.ts';
import { TagsField } from '~/shared/Pickers.tsx';
import { useChannelField } from '~/shared/channelField.ts';

type Status = Call['status'];

const OUTCOMES = {
  ringing: { variant: 'info', text: 'text-info-text' },
  active: { variant: 'success', text: 'text-success-text' },
  answered: { variant: 'success', text: 'text-success-text' },
  missed: { variant: 'destructive', text: 'text-destructive-text' },
  busy: { variant: 'warning', text: 'text-warning-text' },
  failed: { variant: 'destructive', text: 'text-destructive-text' },
  voicemail: { variant: 'secondary', text: 'text-muted-foreground' },
} satisfies Record<Status, { variant: BadgeProps['variant']; text: string }>;

/** Each call status's name. */
export const useCallStatusNames = (): Record<Status, string> => {
  const { t } = useTranslation('frontline');

  return {
    ringing: t('call-ringing', 'Ringing'),
    active: t('call-active', 'On the line'),
    answered: t('call-answered', 'Answered'),
    missed: t('call-missed', 'Missed'),
    busy: t('call-busy', 'Busy'),
    failed: t('call-failed', 'Failed'),
    voicemail: t('call-voicemail', 'Voicemail'),
  };
};

/** Each direction's name. */
export const useDirectionNames = (): Record<Call['direction'], string> => {
  const { t } = useTranslation('frontline');

  return {
    incoming: t('call-incoming', 'Incoming'),
    outgoing: t('call-outgoing', 'Outgoing'),
  };
};

/** The queue by its name from settings with its PBX number after it, or the number alone. */
export const queueLabel = (call: Pick<Call, 'queue' | 'queueName'>) =>
  call.queue && call.queueName ? `${call.queueName} · ${call.queue}` : call.queue;

type Outcome = Pick<Call, 'direction' | 'status'>;

/** An unanswered outgoing attempt isn't a missed customer call. */
const useOutcome = ({ direction, status }: Outcome) => {
  const { t } = useTranslation('frontline');
  const names = useCallStatusNames();

  return direction === 'outgoing' && status === 'missed'
    ? t('call-no-answer', 'No answer')
    : names[status];
};

export const CallStatus = ({ call }: { call: Outcome }) => (
  <Badge variant={OUTCOMES[call.status].variant}>{useOutcome(call)}</Badge>
);

const DIRECTION_ICONS = { incoming: IconPhoneIncoming, outgoing: IconPhoneOutgoing };

/** History names the direction for screen readers. Inbox rows spell it out beside the outcome. */
export const DirectionIcon = ({ call }: { call: Outcome }) => {
  const Icon = DIRECTION_ICONS[call.direction];

  return (
    <Icon
      className={cn('size-4 shrink-0', OUTCOMES[call.status].text)}
      aria-label={useDirectionNames()[call.direction]}
    />
  );
};

export const CallPreview = ({ direction, status }: Outcome) => {
  const Icon = status === 'missed' || status === 'failed' ? IconPhoneX : DIRECTION_ICONS[direction];
  const outcome = useOutcome({ direction, status });

  return (
    <span
      className={cn(
        'flex min-w-0 flex-1 items-center gap-1.5 text-sm font-medium',
        OUTCOMES[status].text,
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="truncate">
        {useDirectionNames()[direction]} · {outcome}
      </span>
    </span>
  );
};

/** The call's tags, its conversation's, picked in place. */
export const CallTags = ({ call }: { call: Call }) => {
  const setTags = useSetCallTags();

  return (
    <TagsField
      tags={conversationTags}
      value={call.tagIds}
      onChange={(tagIds) => setTags.mutate({ id: call.id, tagIds })}
    />
  );
};

/** One icon per call field, the same in the table, the filter and the panel. */
export const CALL_ICONS = {
  customerPhone: IconPhone,
  status: IconProgressCheck,
  direction: IconArrowsExchange,
  number: IconPhoneCall,
  queue: IconUsersGroup,
  extension: IconHash,
  answeredBy: IconUser,
  startedAt: IconCalendarBolt,
  durationSec: IconClock,
  tagIds: IconTag,
};

/**
 * The queues to pick from, by their PBX number: two PBXs' queues with one number are one choice,
 * named as each names it.
 */
const useQueueOptions = () => {
  const queues = useQueues().data ?? [];
  const names = new Map<string, string[]>();

  for (const { queue, name } of queues)
    names.set(queue, [...(names.get(queue) ?? []), ...(name ? [name] : [])]);

  return [...names].map(([value, named]) => ({
    value,
    label: queueLabel({ queue: value, queueName: named.join(', ') || null }) ?? value,
  }));
};

/** Every field the call history narrows by, on the API's `subject.<column>` paths. */
export const useCallFields = (): TListFilterField[] => {
  const { t } = useTranslation('frontline');
  const statuses = useCallStatusNames();
  const directions = useDirectionNames();
  const channelField = useChannelField();
  const queues = useQueueOptions();

  return [
    ...channelField,
    {
      path: 'subject.status',
      label: t('status', 'Status'),
      type: 'select',
      icon: CALL_ICONS.status,
      options: Object.entries(statuses).map(([value, label]) => ({ value, label })),
    },
    {
      path: 'subject.direction',
      label: t('direction', 'Direction'),
      type: 'select',
      icon: CALL_ICONS.direction,
      options: Object.entries(directions).map(([value, label]) => ({ value, label })),
    },
    {
      path: 'subject.customerPhone',
      label: t('customer-phone', 'Customer phone'),
      type: 'text',
      icon: CALL_ICONS.customerPhone,
    },
    {
      path: 'subject.number',
      label: t('line', 'Line'),
      type: 'text',
      icon: CALL_ICONS.number,
    },
    {
      path: 'subject.queue',
      label: t('queue', 'Queue'),
      type: 'select',
      icon: CALL_ICONS.queue,
      options: queues,
    },
    {
      path: 'subject.extension',
      label: t('extension', 'Extension'),
      type: 'text',
      icon: CALL_ICONS.extension,
    },
    {
      path: 'subject.answeredBy',
      label: t('answered-by', 'Answered by'),
      type: 'member',
      icon: CALL_ICONS.answeredBy,
    },
    {
      path: 'subject.startedAt',
      label: t('started-at', 'Started at'),
      type: 'date',
      icon: CALL_ICONS.startedAt,
    },
    {
      path: 'subject.durationSec',
      label: t('duration-seconds', 'Duration (seconds)'),
      type: 'number',
      icon: CALL_ICONS.durationSec,
    },
    { path: 'subject.tagIds', label: t('tags', 'Tags'), type: 'tags', icon: CALL_ICONS.tagIds },
  ];
};

/** The paths a callback, an incoming call nobody talked on, can differ by. */
const CALLBACK_PATHS = new Set([
  'subject.channelId',
  'subject.status',
  'subject.customerPhone',
  'subject.number',
  'subject.queue',
  'subject.startedAt',
  'subject.tagIds',
]);

/** The fields the callbacks narrow by: the call history's that a missed incoming call has. */
export const useCallbackFields = (): TListFilterField[] =>
  useCallFields().filter((field) => CALLBACK_PATHS.has(field.path));

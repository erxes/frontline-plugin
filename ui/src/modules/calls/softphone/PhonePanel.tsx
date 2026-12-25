import {
  IconArrowForwardUp,
  IconDialpad,
  IconMicrophone,
  IconMicrophoneOff,
  IconNotes,
  IconPhone,
  IconPhoneOff,
  IconPlayerPause,
  IconPlayerPlay,
} from '@tabler/icons-react';
import { Badge, type BadgeProps, Button, Empty, Select, cn } from 'erxes-ui';
import { type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { durationText } from '@/calls/queries.ts';
import { PersonAvatar } from '~/shared/Person.tsx';
import { CallerContext } from './CallerContext.tsx';
import { CallNote } from './CallNote.tsx';
import { Transfer } from './CallTools.tsx';
import type { CurrentCall } from './current.ts';
import { QuickDial } from './QuickDial.tsx';
import { DialPad } from './DialPad.tsx';
import type { LivePhone } from './live.ts';
import type { Line, Phone, PhoneCall, PhoneStatus } from './useSip.ts';

/** Seconds since `since`, ticking while it is set. */
const useSeconds = (since: Date | null) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!since) return;

    const timer = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(timer);
  }, [since]);

  return since ? Math.max(0, (now - since.getTime()) / 1000) : null;
};

export const StatusDot = ({ status, className }: { status: PhoneStatus; className?: string }) => (
  <span
    className={cn(
      'size-2 shrink-0 rounded-full',
      className,
      status === 'ready' && 'bg-success',
      status === 'connecting' && 'bg-warning',
      status === 'offline' && 'bg-destructive',
    )}
  />
);

/** What the call is doing: ringing, calling, or how long it has lasted. */
export const useCallText = (call: PhoneCall) => {
  const { t } = useTranslation('frontline');
  const seconds = useSeconds(call.since);

  if (call.talking) return durationText(seconds);

  return call.direction === 'incoming'
    ? t('incoming-call', 'Incoming call')
    : t('calling', 'Calling');
};

/** Who the phone is on a call with, by name when core has one, and how long it has lasted. */
const OnCallHeading = ({ call, caller }: { call: PhoneCall; caller: string | null }) => (
  <div className="flex flex-col items-center py-4 text-center">
    {caller && <PersonAvatar name={caller} className="mb-2" />}
    <div className="max-w-full truncate text-2xl font-semibold tabular-nums">
      {caller ?? call.number}
    </div>
    {caller && <div className="text-sm text-muted-foreground tabular-nums">{call.number}</div>}
    <div className="text-sm text-muted-foreground tabular-nums">{useCallText(call)}</div>
  </div>
);

/** The call the phone is on: who, how long, and what the member can do with it. */
const OnCall = ({
  phone,
  call,
  line,
  caller,
  current,
}: {
  phone: Phone;
  call: PhoneCall;
  line: Line;
  caller: string | null;
  current: CurrentCall;
}) => {
  const { t } = useTranslation('frontline');
  const [tool, setTool] = useState<'keys' | 'transfer' | null>(null);
  const ringing = call.direction === 'incoming' && !call.talking;

  const toggle = (next: 'keys' | 'transfer') => setTool(tool === next ? null : next);

  return (
    <div className="flex flex-col gap-4">
      <OnCallHeading call={call} caller={caller} />
      {/* Before the pickup; once talking, the call's note beside the phone shows the customer. */}
      {current && !call.talking && <CallerContext call={current} />}
      {call.talking ? (
        <div className="grid grid-cols-4 gap-1">
          <Button
            variant={call.muted ? 'default' : 'secondary'}
            aria-pressed={call.muted}
            aria-label={t('mute', 'Mute')}
            onClick={phone.toggleMute}
          >
            {call.muted ? <IconMicrophoneOff /> : <IconMicrophone />}
          </Button>
          <Button
            variant={call.held ? 'default' : 'secondary'}
            aria-pressed={call.held}
            aria-label={t('hold', 'Hold')}
            onClick={phone.toggleHold}
          >
            {call.held ? <IconPlayerPlay /> : <IconPlayerPause />}
          </Button>
          <Button
            variant={tool === 'keys' ? 'default' : 'secondary'}
            aria-pressed={tool === 'keys'}
            aria-label={t('keypad', 'Keypad')}
            onClick={() => toggle('keys')}
          >
            <IconDialpad />
          </Button>
          <Button
            variant={tool === 'transfer' ? 'default' : 'secondary'}
            aria-pressed={tool === 'transfer'}
            aria-label={t('transfer', 'Transfer')}
            onClick={() => toggle('transfer')}
          >
            <IconArrowForwardUp />
          </Button>
        </div>
      ) : null}
      {tool === 'keys' && <DialPad onPress={phone.press} />}
      {tool === 'transfer' && <Transfer accountId={line.accountId} onDone={() => setTool(null)} />}
      <div className="flex gap-2">
        {ringing && (
          <Button className="flex-1" onClick={phone.answer}>
            <IconPhone />
            {t('answer', 'Answer')}
          </Button>
        )}
        <Button variant="destructive" className="flex-1" onClick={phone.hangUp}>
          <IconPhoneOff />
          {ringing ? t('decline', 'Decline') : t('hang-up', 'Hang up')}
        </Button>
      </div>
    </div>
  );
};

/**
 * Where the phone is in a call's life, as one badge: signing in, ready, offline, ringing,
 * calling, talking or on hold. The PBX's own events drive each, through the SIP session.
 */
const PhoneState = ({ phone }: { phone: Phone }) => {
  const { t } = useTranslation('frontline');
  const { call, status } = phone;

  const [variant, text]: [BadgeProps['variant'], string] = call
    ? !call.talking
      ? [
          'info',
          call.direction === 'incoming'
            ? t('incoming-call', 'Incoming call')
            : t('calling', 'Calling'),
        ]
      : call.held
        ? ['warning', t('on-hold', 'On hold')]
        : ['success', t('on-call', 'On a call')]
    : status === 'ready'
      ? ['success', t('phone-ready', 'Ready')]
      : status === 'connecting'
        ? ['warning', t('phone-connecting', 'Connecting')]
        : ['destructive', t('phone-offline', 'Offline')];

  return (
    <Badge variant={variant} className="shrink-0" aria-live="polite">
      {text}
    </Badge>
  );
};

/** The right column with no call note open: what shows there once a call is on. */
const NoNote = () => {
  const { t } = useTranslation('frontline');

  return (
    <div className="rounded-lg border border-dashed lg:col-span-3">
      <Empty>
        <Empty.Header>
          <Empty.Media>
            <IconNotes />
          </Empty.Media>
          <Empty.Title>{t('no-call-note', 'No call on')}</Empty.Title>
          <Empty.Description>
            {t(
              'no-call-note-description',
              'Once a call is on, the caller, your note, tags and tickets show here.',
            )}
          </Empty.Description>
        </Empty.Header>
      </Empty>
    </div>
  );
};

/**
 * The phone's line, or a pick of the member's lines when they have more than one, and where the
 * phone is in a call's life. The pick locks while a call is on.
 */
export const LineHeader = ({
  phone,
  line,
  lines,
  pickLine,
  children,
}: Pick<LivePhone, 'phone' | 'line' | 'lines'> & {
  pickLine: (accountId: string) => void;
  children?: ReactNode;
}) => {
  const { t } = useTranslation('frontline');

  const lineName = ({ name, extension }: Line) =>
    t('phone-line-name', '{{name}}, ext. {{extension}}', { name, extension });

  return (
    <div className="flex items-center justify-between gap-2">
      {lines.length > 1 ? (
        <Select
          disabled={Boolean(phone.call)}
          value={line.accountId}
          onValueChange={(next) => next && pickLine(next)}
        >
          <Select.Trigger aria-label={t('phone-line', 'Line')}>
            <Select.Value>{() => lineName(line)}</Select.Value>
          </Select.Trigger>
          <Select.Content>
            {lines.map((other) => (
              <Select.Item key={other.accountId} value={other.accountId}>
                {lineName(other)}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      ) : (
        <p className="min-w-0 truncate text-sm font-medium">{lineName(line)}</p>
      )}
      <div className="flex shrink-0 items-center gap-1">
        <PhoneState phone={phone} />
        {children}
      </div>
    </div>
  );
};

/**
 * The Phone page: the phone on the left, its line and where it is in the call, then the dial pad
 * or the call with its tools; on the right the note of each call talked on, newest first, until
 * the member closes it. On a narrow screen the notes go under the phone.
 */
export const PhonePanel = ({
  live: { phone, line, lines, pickLine, current, caller, notes, closeNote },
}: {
  live: LivePhone;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-4 p-4 lg:grid-cols-5 lg:items-start">
      <section
        aria-label={t('softphone', 'Phone')}
        className="flex min-w-0 flex-col gap-4 rounded-lg border bg-background p-5 lg:col-span-2"
      >
        <LineHeader phone={phone} line={line} lines={lines} pickLine={pickLine} />
        {phone.call ? (
          <OnCall phone={phone} call={phone.call} line={line} caller={caller} current={current} />
        ) : (
          <QuickDial phone={phone} />
        )}
      </section>
      {notes.length === 0 ? (
        <NoNote />
      ) : (
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-3">
          {notes.map(({ call, caller: name }) => (
            <div key={call.id} className="rounded-lg border bg-background p-5">
              <CallNote
                callId={call.id}
                tagIds={call.tagIds}
                conversationId={call.conversationId}
                customerId={call.customerId}
                customerPhone={call.customerPhone}
                caller={name}
                onClose={() => closeNote(call.id)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

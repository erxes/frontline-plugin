import {
  IconArrowUpRight,
  IconMicrophone,
  IconMicrophoneOff,
  IconPhone,
  IconPhoneIncoming,
  IconPhoneOff,
} from '@tabler/icons-react';
import { addPluginStyles, Button, Popover, toast } from 'erxes-ui';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { PHONE_PATH } from '@/calls/queries.ts';
import { PLUGIN } from '~/plugin.ts';
import { CallerContext } from './CallerContext.tsx';
import { CallNotes } from './CallNotes.tsx';
import { type CurrentCall, useCallNotes, useCurrentCall } from './current.ts';
import { DesktopLink, desktop } from './DesktopLink.tsx';
import { type LivePhone, publishPhone } from './live.ts';
import { QuickDial } from './QuickDial.tsx';
import { Movable, useMoveHandle } from './Movable.tsx';
import { LineHeader, StatusDot, useCallText } from './PhonePanel.tsx';
import { useRingtone } from './ringtone.ts';
import css from './styles.css?inline';
import { type Line, type Phone, type PhoneCall, useSip } from './useSip.ts';

// The ring card and the call bar show on pages the plugin's stylesheet never loads on.
addPluginStyles(`${PLUGIN}:softphone`, css);

type OverPage = { phone: Phone; call: PhoneCall; caller: string | null };

type Ringing = OverPage & { current: CurrentCall };

/** Only the newly mounted line gets this callback, once, even if it reconnects later. */
const usePendingCall = (phone: Phone, name: string, number?: string) => {
  const { t } = useTranslation('frontline');
  const pending = useRef(number);

  useEffect(() => {
    const dial = pending.current;

    if (!dial || (!phone.call && phone.status === 'connecting')) return;
    pending.current = undefined;

    if (phone.call) return;

    if (phone.status === 'ready') phone.dial(dial);
    else
      toast({
        title: name,
        description: t(
          'line-offline-hint',
          'Line offline. Check your connection and SIP settings.',
        ),
      });
  }, [phone, name, t]);
};

/**
 * An incoming call over whatever page the member is on: who, what they rang about before, and
 * Answer or Decline.
 */
const RingCard = ({ phone, call, caller, current }: Ringing) => {
  const { t } = useTranslation('frontline');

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
          <div className="truncate font-semibold tabular-nums">{caller ?? call.number}</div>
          <div className="truncate text-sm text-muted-foreground tabular-nums">
            {caller ? call.number : t('incoming-call', 'Incoming call')}
          </div>
        </div>
      </div>
      {current && <CallerContext call={current} />}
      <div className="flex gap-2">
        <Button className="flex-1" onClick={phone.answer}>
          <IconPhone />
          {t('answer', 'Answer')}
        </Button>
        <Button variant="destructive" className="flex-1" onClick={phone.hangUp}>
          <IconPhoneOff />
          {t('decline', 'Decline')}
        </Button>
      </div>
    </section>
  );
};

/** The call the member is on, while they work on another page: back to the phone, mute, hang up. */
const CallBar = ({ phone, call, caller }: OverPage) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();

  return (
    <div
      className="flex items-center gap-1 rounded-lg border bg-background p-1 shadow-lg"
      {...useMoveHandle()}
    >
      <Button variant="ghost" onClick={() => void navigate(PHONE_PATH)}>
        <StatusDot status={phone.status} />
        <span className="max-w-40 truncate font-medium tabular-nums">{caller ?? call.number}</span>
        <span className="text-muted-foreground tabular-nums">{useCallText(call)}</span>
      </Button>
      {call.talking && (
        <Button
          variant={call.muted ? 'default' : 'ghost'}
          size="icon"
          aria-pressed={call.muted}
          aria-label={t('mute', 'Mute')}
          onClick={phone.toggleMute}
        >
          {call.muted ? <IconMicrophoneOff /> : <IconMicrophone />}
        </Button>
      )}
      <Button
        variant="destructive"
        size="icon"
        aria-label={t('hang-up', 'Hang up')}
        onClick={phone.hangUp}
      >
        <IconPhoneOff />
      </Button>
    </div>
  );
};

/** The idle phone in the corner: its line and state, a way to the Phone page, and its quick dial. */
const PhoneButton = ({
  phone,
  line,
  lines,
  pickLine,
}: {
  phone: Phone;
  line: Line;
  lines: Line[];
  pickLine: LivePhone['pickLine'];
}) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();

  return (
    <Popover>
      <Popover.Trigger
        render={
          <Button
            size="icon"
            className="relative size-10"
            aria-label={line.name + ' · ' + line.extension}
            {...useMoveHandle()}
          >
            <IconPhone className="size-5" />
            <StatusDot
              status={phone.status}
              className="absolute top-0 right-0 size-2.5 ring-2 ring-background"
            />
          </Button>
        }
      />
      <Popover.Content variant="flush" className="w-80 max-w-full" align="end">
        <div className="border-b px-4 py-3">
          <LineHeader phone={phone} line={line} lines={lines} pickLine={pickLine}>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('open-phone-page', 'Open the Phone page')}
              title={t('open-phone-page', 'Open the Phone page')}
              onClick={() => void navigate(PHONE_PATH)}
            >
              <IconArrowUpRight />
            </Button>
          </LineHeader>
        </div>
        <div className="p-4">
          <QuickDial phone={phone} />
        </div>
      </Popover.Content>
    </Popover>
  );
};

/**
 * The phone signed in on one line, for as long as the member is in erxes. Idle over another page
 * it is a button in the corner with its quick dial; the Phone page draws the rest. A call rings
 * as a card, a call on shows as a bar, and each call talked on leaves its note until the member
 * closes it.
 */
const LinePhone = ({
  line,
  lines,
  pickLine,
  number,
}: {
  line: Line;
  lines: Line[];
  pickLine: LivePhone['pickLine'];
  number?: string;
}) => {
  const audio = useRef<HTMLAudioElement>(null);
  const phone = useSip(line, audio);
  const navigate = useNavigate();
  const onPhonePage = useLocation().pathname === PHONE_PATH;
  const { call } = phone;
  const { current, caller } = useCurrentCall(line, phone.callCount, Boolean(call));
  const { notes, closeNote } = useCallNotes(Boolean(call?.talking), current, caller);
  // Over another page, the call on shows as its bar, so its note waits for it to end.
  const overPage = onPhonePage ? [] : notes.filter((note) => !call || note.call.id !== current?.id);

  useRingtone(call?.direction === 'incoming' && !call.talking);

  useEffect(
    () => publishPhone({ phone, line, lines, pickLine, current, caller, notes, closeNote }),
    [phone, line, lines, pickLine, current, caller, notes, closeNote],
  );
  useEffect(() => () => publishPhone(null), []);

  usePendingCall(phone, line.name, number);

  return (
    <Movable>
      {!call && !onPhonePage && (
        <PhoneButton phone={phone} line={line} lines={lines} pickLine={pickLine} />
      )}
      {call &&
        !onPhonePage &&
        (call.direction === 'incoming' && !call.talking ? (
          <RingCard phone={phone} call={call} caller={caller} current={current} />
        ) : (
          <CallBar phone={phone} call={call} caller={caller} />
        ))}
      {overPage.length > 0 && <CallNotes notes={overPage} onClose={closeNote} />}
      {desktop && (
        <DesktopLink
          bridge={desktop}
          phone={phone}
          caller={caller}
          onOpen={() => void navigate(PHONE_PATH)}
        />
      )}
      {/* The other side's voice. */}
      <audio ref={audio} hidden>
        <track kind="captions" />
      </audio>
    </Movable>
  );
};

/** The member's softphone on one of their lines at a time. */
export const SipPhone = ({ lines }: { lines: [Line, ...Line[]] }) => {
  const [first] = lines;
  const [selected, select] = useState<{ accountId: string; number?: string }>(first);
  const line = lines.find((other) => other.accountId === selected.accountId) ?? first;

  return (
    <LinePhone
      key={line.accountId}
      line={line}
      lines={lines}
      pickLine={(accountId, number) => select({ accountId, number })}
      number={line.accountId === selected.accountId ? selected.number : undefined}
    />
  );
};

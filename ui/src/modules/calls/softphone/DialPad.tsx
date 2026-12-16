import { IconBackspace, IconPhoneCall, IconPhone, IconX } from '@tabler/icons-react';
import { Button, Input, usePageHotkey } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { type Call, PHONE_PATH } from '@/calls/queries.ts';
import { useLivePhone } from './live.ts';
import type { PhoneStatus } from './useSip.ts';

/**
 * Calls the caller back on the line they rang, then opens the Phone page with the call. Only a
 * member with a softphone on that line can.
 */
export const CallBack = ({ callback }: { callback: Call }) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const live = useLivePhone();
  const onLine = live?.lines.some((line) => line.accountId === callback.accountId) ?? false;
  const label = t('call-back-number', 'Call back {{number}}', { number: callback.customerPhone });

  const reason = !onLine
    ? t('line-missing', 'No extension on this line')
    : live?.phone.call
      ? t('on-call', 'On a call')
      : live?.line.accountId === callback.accountId && live.phone.status !== 'ready'
        ? live.phone.status === 'offline'
          ? t('phone-offline', 'Offline')
          : t('phone-connecting', 'Connecting')
        : '';

  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={Boolean(reason)}
      title={reason || undefined}
      aria-label={reason ? `${reason}. ${label}` : label}
      onClick={() => {
        if (!live || reason) return;

        const id = 'missedCount' in callback ? callback.id : undefined;

        if (live.line.accountId === callback.accountId) live.phone.dial(callback.customerPhone, id);
        else live.pickLine(callback.accountId, callback.customerPhone, id);
        void navigate(PHONE_PATH);
      }}
    >
      <IconPhoneCall />
      {reason || t('call-back', 'Call back')}
    </Button>
  );
};

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

/**
 * The keyboard keys that press each pad key. `*` is shift+8 or the number pad's, since a bare `*`
 * would be react-hotkeys-hook's any key.
 */
const HOTKEYS: Record<string, { keys: string; byCharacter: boolean }> = {
  '*': { keys: 'shift+8, multiply', byCharacter: false },
  '#': { keys: '#', byCharacter: true },
};

/** One pad key, pressed by a click or by typing it anywhere on the page outside a text box. */
const PadKey = ({ value, onPress }: { value: string; onPress: (key: string) => void }) => {
  const { keys, byCharacter } = HOTKEYS[value] ?? { keys: value, byCharacter: true };

  usePageHotkey(keys, () => onPress(value), { useKey: byCharacter });

  return (
    <Button type="button" variant="secondary" size="lg" onClick={() => onPress(value)}>
      {value}
    </Button>
  );
};

/** The phone's twelve keys, clicked or typed; on a call each sends its tone. */
export const DialPad = ({ onPress }: { onPress: (key: string) => void }) => (
  <div className="grid grid-cols-3 gap-2">
    {KEYS.map((key) => (
      <PadKey key={key} value={key} onPress={onPress} />
    ))}
  </div>
);

/**
 * A number typed, pasted or pressed in, and the button that calls it. Off until the phone is
 * signed in and there is a number, and says which; Backspace and Enter work from anywhere on the
 * page, as the keys do.
 */
export const Dialer = ({
  status,
  onDial,
}: {
  status: PhoneStatus;
  onDial: (number: string) => void;
}) => {
  const { t } = useTranslation('frontline');
  const [number, setNumber] = useState('');
  const ready = status === 'ready';
  const dialable = ready && number.trim().length > 0;

  const dial = () => {
    if (dialable) onDial(number.trim());
  };

  usePageHotkey('backspace', () => setNumber((typed) => typed.slice(0, -1)));
  // Enter on a button elsewhere (Create ticket, Resolve) is that button's, not a call.
  usePageHotkey('enter', dial, {
    when: () => dialable && document.activeElement === document.body,
  });

  const callLabel = ready
    ? t('call', 'Call')
    : status === 'connecting'
      ? t('phone-connecting', 'Connecting')
      : t('phone-offline', 'Offline');

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        dial();
      }}
    >
      <div className="flex items-center gap-1">
        <Input
          value={number}
          inputMode="tel"
          autoComplete="tel"
          aria-label={t('phone-number', 'Phone number')}
          placeholder={t('phone-number-placeholder', 'Type or paste a number')}
          onChange={(event) => setNumber(event.target.value.replace(/[^\d*#+]/g, ''))}
        />
        {number && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('delete-digit', 'Delete a digit')}
              onClick={() => setNumber(number.slice(0, -1))}
            >
              <IconBackspace />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('clear-number', 'Clear the number')}
              onClick={() => setNumber('')}
            >
              <IconX />
            </Button>
          </>
        )}
      </div>
      <DialPad onPress={(key) => setNumber((typed) => typed + key)} />
      <Button type="submit" size="lg" disabled={!dialable}>
        <IconPhone />
        {callLabel}
      </Button>
    </form>
  );
};

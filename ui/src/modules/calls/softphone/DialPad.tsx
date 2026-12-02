import { IconBackspace, IconPhone, IconX } from '@tabler/icons-react';
import { Button, Input, usePageHotkey } from 'erxes-ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PhoneStatus } from './useSip.ts';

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
    <Button variant="secondary" size="lg" onClick={() => onPress(value)}>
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
  const form = useRef<HTMLFormElement>(null);
  const ready = status === 'ready';
  const dialable = ready && number.trim().length > 0;

  const dial = () => {
    if (dialable) onDial(number.trim());
  };

  usePageHotkey('backspace', () => setNumber((typed) => typed.slice(0, -1)));
  // Enter on a button elsewhere (Create ticket, Resolve) is that button's, not a call.
  usePageHotkey('enter', dial, {
    when: () =>
      dialable &&
      (document.activeElement === document.body ||
        Boolean(form.current?.contains(document.activeElement))),
  });

  const callLabel = ready
    ? t('call', 'Call')
    : status === 'connecting'
      ? t('phone-connecting', 'Connecting')
      : t('phone-offline', 'Offline');

  return (
    <form
      ref={form}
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

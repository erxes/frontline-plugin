import { IconRefresh, IconSend2 } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Button, Collapsible, Form, IconTip, InputGroup, Spinner, Textarea } from 'erxes-ui';
import { type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { type Turn, TurnView } from './TryTurn.tsx';

/**
 * A chat with the agent as a customer. `save` keeps the page's changes first and tells the
 * version, so what is on screen answers; one changed since the last message starts afresh, after
 * `ad` when one is given, as a customer who opened it.
 */
const useTry = (agentId: string, save: () => Promise<string | undefined>, ad: string) => {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [asked, setAsked] = useState<string>();
  const ask = useMutation(orpc.agents.try.mutationOptions());

  const say = (turn: Turn) => setTurns((was) => [...was, turn]);

  const answer = async (text: string, restart: boolean) => {
    say({ id: crypto.randomUUID(), from: 'customer', text });

    const opened = restart && ad.trim() ? ad : undefined;

    await ask.mutateAsync({ id: agentId, text, restart, ad: opened }).then(
      (said) => say({ id: crypto.randomUUID(), from: 'agent', said }),
      (error: Error) => say({ id: crypto.randomUUID(), from: 'error', text: error.message }),
    );
  };

  return {
    turns,
    busy: ask.isPending,
    send: async (text: string) => {
      const version = await save();

      if (!version) return false;

      setAsked(version);
      void answer(text, asked !== version);

      return true;
    },
    startOver: () => {
      setTurns([]);
      setAsked(undefined);
    },
  };
};

/** The customer's next message; Enter sends it, and it comes back when `onSend` says it didn't go. */
const Ask = ({ busy, onSend }: { busy: boolean; onSend: (text: string) => Promise<boolean> }) => {
  const { t } = useTranslation('frontline');
  const [text, setText] = useState('');
  const label = t('agent-ask', 'Ask as a customer');

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    const message = text.trim();

    if (!message || busy) return;

    setText('');

    if (!(await onSend(message))) setText((written) => written || text);
  };

  return (
    <form onSubmit={(event) => void submit(event)}>
      <InputGroup>
        <InputGroup.Input
          value={text}
          onChange={(event) => setText(event.target.value)}
          autoComplete="off"
          maxLength={10_000}
          placeholder={label}
          aria-label={label}
        />
        <InputGroup.Addon align="end">
          <Button
            type="submit"
            variant="ghost"
            size="icon"
            aria-label={t('send', 'Send')}
            disabled={busy}
          >
            <IconSend2 />
          </Button>
        </InputGroup.Addon>
      </InputGroup>
    </form>
  );
};

/** The text of an ad or post the trial's customer opened, sent before their first message. */
const AdField = ({ ad, onChange }: { ad: string; onChange: (ad: string) => void }) => {
  const { t } = useTranslation('frontline');
  const label = t('agent-try-ad', 'Ad or post text');

  return (
    <Collapsible>
      <Collapsible.Trigger>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Collapsible.TriggerIcon />
          {t('agent-try-simulate-ad', 'Simulate an ad')}
        </span>
      </Collapsible.Trigger>
      <Collapsible.Panel>
        <Textarea
          className="mt-2"
          rows={3}
          maxLength={2000}
          value={ad}
          onChange={(event) => onChange(event.target.value)}
          aria-label={label}
          placeholder={t(
            'agent-try-ad-placeholder',
            'Paste a Facebook or Instagram ad or post. It goes before the first message, as when a customer opens the ad.',
          )}
        />
      </Collapsible.Panel>
    </Collapsible>
  );
};

/** Try it: ask the agent what a customer would, and read its answer. */
export const TryCard = ({
  agentId,
  save,
}: {
  agentId: string;
  save: () => Promise<string | undefined>;
}) => {
  const { t } = useTranslation('frontline');
  const [ad, setAd] = useState('');
  const { turns, busy, send, startOver } = useTry(agentId, save, ad);

  return (
    <Form.Section
      title={t('agent-try', 'Try it')}
      action={
        turns.length > 0 && (
          <IconTip label={t('agent-start-over', 'Start over')}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('agent-start-over', 'Start over')}
              disabled={busy}
              onClick={startOver}
            >
              <IconRefresh />
            </Button>
          </IconTip>
        )
      }
    >
      <ul
        aria-label={t('agent-try', 'Try it')}
        aria-live="polite"
        className="flex h-96 flex-col gap-3 overflow-y-auto"
      >
        {!turns.length && (
          <li className="text-sm text-muted-foreground">
            {t(
              'agent-trial-empty',
              'Ask a sample question to check this agent’s sources. Only you see this trial.',
            )}
          </li>
        )}
        {turns.map((turn) => (
          <TurnView key={turn.id} turn={turn} />
        ))}
        {busy && (
          <li>
            <Spinner size="sm" aria-label={t('agent-answering', 'Answering')} />
          </li>
        )}
      </ul>
      <AdField ad={ad} onChange={setAd} />
      <Ask busy={busy} onSend={send} />
    </Form.Section>
  );
};

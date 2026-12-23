import { IconRefresh, IconSend2, IconUserShare } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Button, cn, Form, IconTip, InputGroup, Spinner } from 'erxes-ui';
import { type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BotText } from '@/inbox/MessageContent.tsx';
import { orpc } from '~/orpc.ts';

type Turn = { id: string; from: 'customer' | 'agent' | 'error'; text: string; handedOff?: string };

const TurnView = ({ turn }: { turn: Turn }) => {
  const { t } = useTranslation('frontline');

  return (
    <li
      className={cn(
        'flex max-w-full flex-col gap-1',
        turn.from === 'customer' ? 'items-end' : 'items-start',
      )}
    >
      <p
        role={turn.from === 'error' ? 'alert' : undefined}
        className={cn(
          'max-w-full rounded-lg px-3 py-2 text-sm wrap-break-word whitespace-pre-wrap',
          turn.from === 'customer' && 'bg-primary text-primary-foreground',
          turn.from === 'agent' && 'bg-muted',
          turn.from === 'error' && 'bg-destructive/10 text-destructive-text',
        )}
      >
        {turn.from === 'agent' ? <BotText content={turn.text} /> : turn.text}
      </p>
      {turn.handedOff && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <IconUserShare className="size-3.5 shrink-0" aria-hidden />
          {t('agent-handed-off', 'Handed to a person: {{reason}}', { reason: turn.handedOff })}
        </span>
      )}
    </li>
  );
};

/**
 * A chat with the agent as a customer. `save` keeps the page's changes first and tells the
 * version, so what is on screen answers; one changed since the last message starts afresh.
 */
const useTry = (agentId: string, save: () => Promise<string | undefined>) => {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [asked, setAsked] = useState<string>();
  const ask = useMutation(orpc.agents.try.mutationOptions());

  const say = (turn: Omit<Turn, 'id'>) =>
    setTurns((was) => [...was, { id: crypto.randomUUID(), ...turn }]);

  const answer = async (text: string, restart: boolean) => {
    say({ from: 'customer', text });

    await ask.mutateAsync({ id: agentId, text, restart }).then(
      (said) => say({ from: 'agent', text: said.answer, handedOff: said.handedOff ?? undefined }),
      (error: Error) => say({ from: 'error', text: error.message }),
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

/** Try it: ask the agent what a customer would, and read its answer. */
export const TryCard = ({
  agentId,
  save,
}: {
  agentId: string;
  save: () => Promise<string | undefined>;
}) => {
  const { t } = useTranslation('frontline');
  const { turns, busy, send, startOver } = useTry(agentId, save);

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
      <Ask busy={busy} onSend={send} />
    </Form.Section>
  );
};

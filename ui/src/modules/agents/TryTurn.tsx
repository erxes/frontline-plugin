import { IconUserShare } from '@tabler/icons-react';
import { cn, Collapsible } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { AgentCall } from '@/inbox/AgentActivity.tsx';
import { AgentBlocks } from '@/inbox/AgentBlocks.tsx';
import { BotText } from '@/inbox/MessageContent.tsx';
import type { TryAnswer } from './queries.ts';

export type Turn =
  | { id: string; from: 'customer' | 'error'; text: string }
  | { id: string; from: 'agent'; said: TryAnswer };

/** The model that answered and, folded, the API calls it made. */
const Trace = ({ said: { model, calls } }: { said: TryAnswer }) => {
  const { t } = useTranslation('frontline');

  const modelLabel = model && <span className="font-mono">{model}</span>;

  if (calls.length === 0)
    return modelLabel && <span className="text-xs text-muted-foreground">{modelLabel}</span>;

  return (
    <Collapsible className="w-full">
      <Collapsible.Trigger>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Collapsible.TriggerIcon />
          {t('agent-try-calls', {
            defaultValue_one: 'Used {{count}} tool',
            defaultValue_other: 'Used {{count}} tools',
            count: calls.length,
          })}
          {model && <span aria-hidden>·</span>}
          {modelLabel}
        </span>
      </Collapsible.Trigger>
      <Collapsible.Panel>
        <ul className="mt-1 flex flex-col gap-1" aria-label={t('agent-run-calls', 'API calls')}>
          {calls.map((call) => (
            <AgentCall key={call.id} call={call} />
          ))}
        </ul>
      </Collapsible.Panel>
    </Collapsible>
  );
};

/** What the agent said: its answer, what it showed, why it handed off and the calls it made. */
export const AgentTurn = ({ said }: { said: TryAnswer }) => {
  const { t } = useTranslation('frontline');

  return (
    <>
      {said.answer && (
        <p className="max-w-full rounded-lg bg-muted px-3 py-2 text-sm wrap-break-word whitespace-pre-wrap">
          <BotText content={said.answer} />
        </p>
      )}
      <AgentBlocks blocks={said.blocks} />
      {said.handedOff && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <IconUserShare className="size-3.5 shrink-0" aria-hidden />
          {t('agent-handed-off', 'Handed to a person: {{reason}}', { reason: said.handedOff })}
        </span>
      )}
      <Trace said={said} />
    </>
  );
};

/** One message of the trial: the customer's, the agent's with what it showed and did, or an error. */
export const TurnView = ({ turn }: { turn: Turn }) => (
  <li
    className={cn(
      'flex max-w-full flex-col gap-1',
      turn.from === 'customer' ? 'items-end' : 'items-start',
    )}
  >
    {turn.from === 'agent' ? (
      <AgentTurn said={turn.said} />
    ) : (
      <p
        role={turn.from === 'error' ? 'alert' : undefined}
        className={cn(
          'max-w-full rounded-lg px-3 py-2 text-sm wrap-break-word whitespace-pre-wrap',
          turn.from === 'customer'
            ? 'bg-primary text-primary-foreground'
            : 'bg-destructive/10 text-destructive-text',
        )}
      >
        {turn.text}
      </p>
    )}
  </li>
);

import { IconTrash } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Badge, Button, Input, Label, Select, Skeleton, Textarea } from 'erxes-ui';
import { type SubmitEvent, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { ListError } from '~/shared/List.tsx';
import { useConfirmDelete } from '~/shared/Records.tsx';
import { CheckChips } from './CheckChips.tsx';
import {
  type EvalCase,
  type Outcome,
  OUTCOMES,
  useEvalCases,
  useEvalChange,
  useEvalLabels,
} from './queries.ts';

const OutcomeSelect = ({
  value,
  onChange,
  disabled,
}: {
  value: Outcome;
  onChange: (outcome: Outcome) => void;
  disabled?: boolean;
}) => {
  const { t } = useTranslation('frontline');
  const labels = useEvalLabels();

  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        const picked = OUTCOMES.find((one) => one === next);

        if (picked) onChange(picked);
      }}
    >
      <Select.Trigger className="w-36" aria-label={t('eval-expected', 'Expected outcome')}>
        <Select.Value>{labels.outcome(value)}</Select.Value>
      </Select.Trigger>
      <Select.Content>
        {OUTCOMES.map((one) => (
          <Select.Item key={one} value={one}>
            {labels.outcome(one)}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
};

/** A case written by hand: what the customer asks, and what the agent should do. */
const NewCase = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('frontline');
  const ids = { title: useId(), message: useId() };
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [outcome, setOutcome] = useState<Outcome>('answer');
  const change = useEvalChange();
  const create = useMutation(orpc.agents.evals.createCases.mutationOptions(change));

  const add = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.mutate(
      {
        agentId,
        cases: [
          {
            title: title.trim() || message.trim().slice(0, 80),
            customerMessage: message,
            expectedOutcome: outcome,
          },
        ],
      },
      {
        onSuccess: () => {
          setTitle('');
          setMessage('');
        },
      },
    );
  };

  return (
    <form className="flex flex-col gap-3 rounded-lg border bg-background p-4" onSubmit={add}>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex flex-1 flex-col gap-1.5">
          <Label htmlFor={ids.title}>{t('eval-case-title', 'Title')}</Label>
          <Input
            id={ids.title}
            value={title}
            maxLength={200}
            placeholder={t('eval-case-title-placeholder', 'Delivery time')}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>{t('eval-expected', 'Expected outcome')}</Label>
          <OutcomeSelect value={outcome} onChange={setOutcome} />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.message}>{t('eval-customer-message', 'Customer message')}</Label>
        <Textarea
          id={ids.message}
          rows={2}
          value={message}
          maxLength={10_000}
          placeholder={t('eval-case-message-placeholder', 'How long does delivery take?')}
          onChange={(event) => setMessage(event.target.value)}
        />
      </div>
      <Button type="submit" className="self-end" disabled={!message.trim() || create.isPending}>
        {t('eval-add-case', 'Add case')}
      </Button>
    </form>
  );
};

/** One case: its message, the member's answer when it came from a chat, outcome and checks. */
const CaseRow = ({ evalCase }: { evalCase: EvalCase }) => {
  const { t } = useTranslation('frontline');
  const change = useEvalChange();
  const confirm = useConfirmDelete();
  const update = useMutation(orpc.agents.evals.updateCase.mutationOptions(change));
  const remove = useMutation(orpc.agents.evals.deleteCase.mutationOptions(change));

  const deleteCase = async () => {
    await confirm(t('eval-delete-case-confirm', 'Delete this eval case? Past results keep it.'));
    remove.mutate({ id: evalCase.id });
  };

  return (
    <li className="flex flex-col gap-2 border-b p-4 last:border-b-0">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-sm font-medium">{evalCase.title}</span>
          <p className="line-clamp-3 text-sm wrap-break-word whitespace-pre-wrap">
            {evalCase.customerMessage}
          </p>
          {evalCase.referenceAnswer && (
            <p className="line-clamp-2 text-xs wrap-break-word whitespace-pre-wrap text-muted-foreground">
              {t('eval-member-answered', 'A member answered: {{answer}}', {
                answer: evalCase.referenceAnswer,
              })}
            </p>
          )}
        </div>
        {evalCase.sourceConversationId && (
          <Badge variant="muted" className="max-sm:hidden">
            {t('eval-from-chat', 'From a chat')}
          </Badge>
        )}
        <OutcomeSelect
          value={evalCase.expectedOutcome}
          disabled={update.isPending}
          onChange={(expectedOutcome) => update.mutate({ id: evalCase.id, expectedOutcome })}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('eval-delete-case', 'Delete case')}
          disabled={remove.isPending}
          onClick={() => void deleteCase().catch(() => null)}
        >
          <IconTrash />
        </Button>
      </div>
      <CheckChips
        checks={evalCase.checks}
        onChange={(checks) => update.mutate({ id: evalCase.id, checks })}
      />
    </li>
  );
};

/** The agent's eval cases, with a form for a new one on top. */
export const CasesCard = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('frontline');
  const cases = useEvalCases(agentId);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">
        {t('eval-cases-count', 'Cases ({{count}})', { count: cases.data?.length ?? 0 })}
      </h2>
      <NewCase agentId={agentId} />
      {cases.error ? (
        <ListError error={cases.error} retry={() => void cases.refetch()} />
      ) : !cases.data ? (
        <Skeleton className="h-40" />
      ) : cases.data.length === 0 ? (
        <p className="rounded-lg border bg-background p-6 text-center text-sm text-muted-foreground">
          {t(
            'eval-no-cases',
            'No cases yet. Write one above, or bring questions members answered from past chats.',
          )}
        </p>
      ) : (
        <ul className="rounded-lg border bg-background">
          {cases.data.map((evalCase) => (
            <CaseRow key={evalCase.id} evalCase={evalCase} />
          ))}
        </ul>
      )}
    </section>
  );
};

import { skipToken, useQuery } from '@tanstack/react-query';
import {
  amountStep,
  CurrencyField,
  fromAmountInput,
  Input,
  isCurrencyCode,
  Select,
  Skeleton,
  toAmountInput,
  useHostSession,
} from 'erxes-ui';
import { useId } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { ListError } from '~/shared/List.tsx';
import type { AgentAction, AgentFields } from './queries.ts';

type Rule = AgentFields['actionRules'][number];

/** How the page says a rule: `limit` is doing it itself up to an amount. */
const CHOICES = ['ask', 'limit', 'allow', 'never'] as const;

type Choice = (typeof CHOICES)[number];

const isChoice = (value: unknown): value is Choice => CHOICES.some((one) => one === value);

const choiceOf = (rule: Rule | undefined): Choice => {
  if (!rule) return 'ask';

  return rule.action === 'allow' && rule.limitAmount !== null ? 'limit' : rule.action;
};

/** The organisation's currencies, its own first. */
const useCurrencies = () => {
  const organization = useHostSession()?.organization;

  return [
    ...new Set([organization?.currency ?? 'MNT', ...(organization?.currencies ?? [])]),
  ].filter(isCurrencyCode);
};

/** The most it may do itself for one customer in a day, in the middle of the sentence. */
const Limit = ({
  rule,
  name,
  onChange,
}: {
  rule: Rule;
  name: string;
  onChange: (rule: Rule) => void;
}) => {
  const { t } = useTranslation('frontline');
  const currencies = useCurrencies();
  const hint = useId();
  const currency = rule.limitCurrency ?? currencies[0] ?? 'MNT';
  const amount = rule.limitAmount ?? 0;

  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <span className="flex flex-wrap items-center gap-2">
        {t('agent-limit-up-to', 'Up to')}
        <Input
          type="number"
          inputMode="decimal"
          min={0}
          step={amountStep(currency)}
          defaultValue={amount > 0 ? toAmountInput(amount, currency) : ''}
          key={currency}
          placeholder="0"
          className="w-28"
          aria-label={t('agent-limit-amount', 'The most it does itself: {{action}}', {
            action: name,
          })}
          aria-describedby={hint}
          onChange={(event) =>
            onChange({
              ...rule,
              limitAmount: Math.max(0, fromAmountInput(event.target.value, currency) ?? 0),
              limitCurrency: currency,
            })
          }
        />
        <CurrencyField.SelectCurrency
          display="code"
          className="w-24"
          aria-label={t('currency', 'Currency')}
          currencies={currencies}
          value={isCurrencyCode(currency) ? currency : undefined}
          onChange={(next) => onChange({ ...rule, limitAmount: 0, limitCurrency: next })}
        />
        {t('agent-limit-per', 'for one customer in 24 hours.')}
      </span>
      <span id={hint} className="text-muted-foreground">
        {amount > 0
          ? t('agent-limit-above', 'Above that, or in another currency, it asks first.')
          : t('agent-limit-empty', 'Without an amount it asks first every time.')}
      </span>
    </div>
  );
};

/** One thing the agent can change, as a sentence: "Refund an order: it asks a person first". */
const ActionRow = ({
  action: { procedure, summary, hasAmount, signedIn },
  rule,
  onChange,
}: {
  action: AgentAction;
  rule: Rule | undefined;
  onChange: (rule: Rule | null) => void;
}) => {
  const { t } = useTranslation('frontline');
  const [currency] = useCurrencies();
  const choice = choiceOf(rule);

  const words: Record<Choice, string> = {
    ask: t('agent-rule-ask', 'asks a person first'),
    limit: t('agent-rule-limit', 'does it itself, up to a limit'),
    allow: t('agent-rule-allow', 'does it itself'),
    never: t('agent-rule-never', 'never does it'),
  };

  const pick = (next: unknown) => {
    if (!isChoice(next)) return;

    if (next === 'ask') return onChange(null);

    return onChange({
      procedure,
      action: next === 'limit' ? 'allow' : next,
      limitAmount: next === 'limit' ? 0 : null,
      limitCurrency: next === 'limit' ? (currency ?? 'MNT') : null,
    });
  };

  return (
    <li className="flex flex-col gap-3 border-t py-3 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
        <span className="min-w-0 basis-full text-sm sm:flex-1 sm:basis-0">
          <span className="font-medium wrap-break-word">{summary}</span>
          {signedIn && (
            <span className="block text-xs text-muted-foreground">
              {t('agent-action-signed-in', 'For customers who signed in')}
            </span>
          )}
        </span>
        <Select value={choice} onValueChange={pick}>
          <Select.Trigger
            className="w-full sm:w-64"
            aria-label={t('agent-rule-of', '{{action}}: the agent', { action: summary })}
          >
            <Select.Value>{words[choice]}</Select.Value>
          </Select.Trigger>
          <Select.Content>
            {CHOICES.filter((one) => hasAmount || one !== 'limit').map((one) => (
              <Select.Item key={one} value={one}>
                {words[one]}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </div>
      {rule && choice === 'limit' && <Limit rule={rule} name={summary} onChange={onChange} />}
    </li>
  );
};

/**
 * What the agent may change through its business app, each a sentence the owner finishes. Whatever
 * has no rule, now or added to the app later, asks a person first.
 */
export const ActionsCard = () => {
  const { t } = useTranslation('frontline');
  const { control, setValue } = useFormContext<AgentFields>();
  const [portalId, rules] = useWatch({ control, name: ['portalId', 'actionRules'] });

  const actions = useQuery(
    orpc.agents.actions.queryOptions({ input: portalId ? { portalId } : skipToken, retry: false }),
  );

  if (!portalId) return null;

  const setRule = (procedure: string, rule: Rule | null) =>
    setValue(
      'actionRules',
      [...rules.filter((one) => one.procedure !== procedure), ...(rule ? [rule] : [])],
      { shouldDirty: true },
    );

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-background p-5">
      <div>
        <h2 className="text-base font-semibold">{t('agent-actions', 'What it may do')}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            'agent-actions-hint',
            'It looks things up freely. When a customer wants something done, it follows these rules. Anything not listed asks a person first.',
          )}
        </p>
      </div>
      {actions.error ? (
        <ListError error={actions.error} retry={() => void actions.refetch()} />
      ) : actions.data ? (
        actions.data.length > 0 ? (
          <ul className="flex flex-col">
            {actions.data.map((action) => (
              <ActionRow
                key={action.procedure}
                action={action}
                rule={rules.find((one) => one.procedure === action.procedure)}
                onChange={(rule) => setRule(action.procedure, rule)}
              />
            ))}
          </ul>
        ) : (
          <p className="text-sm">
            {t('agent-actions-none', 'This app has nothing the agent can change, only look up.')}
          </p>
        )
      ) : (
        <div aria-busy className="flex flex-col gap-3">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      )}
    </section>
  );
};

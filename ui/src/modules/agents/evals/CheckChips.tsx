import { IconPlus } from '@tabler/icons-react';
import { Badge, Button, Input, Label, Popover, Select } from 'erxes-ui';
import { type SubmitEvent, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type CheckResult, type EvalCheck, useEvalLabels } from './queries.ts';

type CheckType = EvalCheck['type'];

const TYPES: CheckType[] = [
  'must_not_handoff',
  'must_handoff',
  'contains',
  'not_contains',
  'max_chars',
  'must_use_tool',
];

/** A check of `type` with `value`, or undefined while the value it needs is missing. */
const checkOf = (type: CheckType, value: string): EvalCheck | undefined => {
  const text = value.trim();

  switch (type) {
    case 'must_handoff':
    case 'must_not_handoff':
      return { type };
    case 'max_chars': {
      const most = Number.parseInt(text, 10);

      return most > 0 ? { type, value: most } : undefined;
    }

    default:
      return text ? { type, value: text } : undefined;
  }
};

/** A check, the same each time it shows: a case has each check once. */
const keyOf = (check: Pick<CheckResult, 'type' | 'value'>) =>
  `${check.type}:${'value' in check ? String(check.value) : ''}`;

/** Adds a check: what it tests, and the phrase, length or tool it tests for. */
const AddCheck = ({ onAdd }: { onAdd: (check: EvalCheck) => void }) => {
  const { t } = useTranslation('frontline');
  const labels = useEvalLabels();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<CheckType>('contains');
  const [value, setValue] = useState('');
  const check = checkOf(type, value);
  const needsValue = type !== 'must_handoff' && type !== 'must_not_handoff';

  const add = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!check) return;
    onAdd(check);
    setValue('');
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        render={
          <Button variant="ghost" size="xs">
            <IconPlus />
            {t('eval-add-check', 'Check')}
          </Button>
        }
      />
      <Popover.Content className="w-72">
        <form className="flex flex-col gap-3" onSubmit={add}>
          <Select
            value={type}
            onValueChange={(next) => {
              const picked = TYPES.find((one) => one === next);

              if (picked) setType(picked);
            }}
          >
            <Select.Trigger aria-label={t('eval-check-type', 'What it checks')}>
              <Select.Value>{labels.check({ type, value: '…' })}</Select.Value>
            </Select.Trigger>
            <Select.Content>
              {TYPES.map((one) => (
                <Select.Item key={one} value={one}>
                  {labels.check({ type: one, value: '…' })}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
          {needsValue && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={id}>
                {type === 'max_chars'
                  ? t('eval-check-length', 'Characters')
                  : type === 'must_use_tool'
                    ? t('eval-check-tool', 'API procedure or tool')
                    : t('eval-check-phrase', 'Phrase')}
              </Label>
              <Input
                id={id}
                value={value}
                inputMode={type === 'max_chars' ? 'numeric' : undefined}
                maxLength={200}
                onChange={(event) => setValue(event.target.value)}
              />
            </div>
          )}
          <Button type="submit" size="sm" disabled={!check}>
            {t('add', 'Add')}
          </Button>
        </form>
      </Popover.Content>
    </Popover>
  );
};

/** A case's checks as chips, each removable, and the button that adds one, when editable. */
export const CheckChips = ({
  checks,
  onChange,
}: {
  checks: EvalCheck[];
  onChange?: (checks: EvalCheck[]) => void;
}) => {
  const labels = useEvalLabels();

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {checks.map((check, at) => (
        <Badge
          key={keyOf(check)}
          variant="secondary"
          onClose={onChange ? () => onChange(checks.filter((_, other) => other !== at)) : undefined}
        >
          {labels.check(check)}
        </Badge>
      ))}
      {onChange && (
        <AddCheck
          onAdd={(check) => {
            if (!checks.some((one) => keyOf(one) === keyOf(check))) onChange([...checks, check]);
          }}
        />
      )}
    </div>
  );
};

/** How each check of a result went, as pass and fail badges. */
export const CheckResults = ({ results }: { results: CheckResult[] }) => {
  const labels = useEvalLabels();

  return (
    <ul className="flex flex-col gap-1">
      {results.map((result) => (
        <li key={keyOf(result)} className="flex flex-col gap-0.5">
          <Badge
            variant={result.passed ? 'success' : 'destructive'}
            className="h-auto w-fit max-w-full wrap-break-word whitespace-normal"
          >
            {result.passed ? '✓' : '✗'} {labels.check(result)}
          </Badge>
          {result.detail && (
            <span className="text-xs wrap-break-word text-muted-foreground">{result.detail}</span>
          )}
        </li>
      ))}
    </ul>
  );
};

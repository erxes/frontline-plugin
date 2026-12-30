import { IconPlus, IconX } from '@tabler/icons-react';
import { Badge, Button, Input } from 'erxes-ui';
import { type ChangeEvent, type KeyboardEvent, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import type { Account } from './useIntegrations.ts';
import { MemberChip } from '~/shared/Person.tsx';
// What the integrations page and the account and bot panels share.

/** Whether the provider last answered for the account or bot. */
export const StatusBadge = ({
  status,
  checkedAt,
}: {
  status: Account['status'];
  checkedAt?: Date | null;
}) => {
  const { t } = useTranslation('frontline');

  if (status === 'healthy' && checkedAt === null)
    return <Badge>{t('not-checked', 'Not checked')}</Badge>;

  if (status === 'disconnected') return <Badge>{t('disconnected', 'Disconnected')}</Badge>;

  return (
    <Badge variant={status === 'healthy' ? 'success' : 'destructive'}>
      {status === 'healthy' ? t('working', 'Working') : t('needs-repair', 'Needs repair')}
    </Badge>
  );
};

/** One row of a panel's list: its text, who it is, and a button that takes it out. */
export const ItemRow = ({
  label,
  hint,
  memberId,
  onRemove,
}: {
  label: string;
  hint?: string;
  memberId?: string;
  onRemove: () => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <li className="flex min-h-9 items-center gap-2 text-sm">
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="truncate">{label}</span>
        {memberId && <MemberChip id={memberId} />}
        {hint && <span className="truncate text-muted-foreground">{hint}</span>}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t('remove-item', 'Remove {{name}}', { name: label })}
        onClick={onRemove}
      >
        <IconX />
      </Button>
    </li>
  );
};

/**
 * A row's inputs and its Add button, cleared once the item is added; Enter in an input adds it
 * too. No form of its own, so it can sit in a form that saves more, such as connect: a required
 * input left empty takes the focus instead of blocking that form.
 */
export const AddRow = ({
  fields,
  onAdd,
}: {
  fields: {
    name: string;
    label: string;
    maxLength?: number;
    required?: boolean;
    type?: string;
    /** What the value must look like; a value that doesn't keeps the row and says why. */
    pattern?: { test: RegExp; message: string };
    inputMode?: 'numeric' | 'text';
  }[];
  onAdd: (values: Record<string, string>) => void;
}) => {
  const { t } = useTranslation('frontline');
  const row = useRef<HTMLFieldSetElement>(null);

  const add = () => {
    const inputs = [...(row.current?.querySelectorAll('input') ?? [])];

    const empty = fields.findIndex(
      (field, index) => field.required && !inputs[index]?.value.trim(),
    );

    if (empty !== -1) return inputs[empty]?.focus();

    const wrong = fields.findIndex(
      (field, index) =>
        field.pattern &&
        inputs[index]?.value.trim() &&
        !field.pattern.test.test(inputs[index].value.trim()),
    );

    if (wrong !== -1) {
      const input = inputs[wrong];

      input?.setCustomValidity(fields[wrong]?.pattern?.message ?? '');
      input?.reportValidity();

      return;
    }

    onAdd(
      Object.fromEntries(
        fields.map(({ name }, index) => [name, inputs[index]?.value.trim() ?? '']),
      ),
    );

    for (const input of inputs) input.value = '';
  };

  return (
    <fieldset ref={row} className="m-0 flex min-w-0 items-center gap-2 border-0 p-0 py-1">
      {fields.map((field) => (
        <Input
          key={field.name}
          type={field.type}
          aria-required={field.required}
          maxLength={field.maxLength}
          aria-label={field.label}
          placeholder={field.label}
          inputMode={field.inputMode}
          onChange={(event: ChangeEvent<HTMLInputElement>) =>
            event.currentTarget.setCustomValidity('')
          }
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key !== 'Enter') return;

            event.preventDefault();
            add();
          }}
        />
      ))}
      <Button type="button" variant="secondary" onClick={add}>
        <IconPlus />
        {t('add', 'Add')}
      </Button>
    </fieldset>
  );
};

import {
  DateField,
  Input,
  LookupPicker,
  Switch,
  Textarea,
  type TDataValue,
  textOf,
} from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badges, PickerField } from '~/shared/Pickers.tsx';
import {
  pickedIds,
  pickedValue,
  picksMany,
  recordSourceOf,
  useRecordOptions,
} from '~/shared/recordOptions.ts';
import { type Field, kindOf, useOptionLabel, textsOf } from './fieldKinds.ts';

/** The records a member or relation field links, picked by name; ids only show with no lookup. */
const RecordFieldInput = ({
  field,
  value,
  onChange,
}: {
  field: Field;
  value: TDataValue | undefined;
  onChange: (value: TDataValue) => void;
}) => {
  const { t } = useTranslation('frontline');
  const [search, setSearch] = useState('');
  const source = recordSourceOf(field);
  const ids = pickedIds(value);
  const lookup = useRecordOptions(field, ids, search);

  if (!source || !lookup) return <span className="truncate">{ids.join(', ')}</span>;

  return (
    <LookupPicker
      lookup={lookup}
      value={ids}
      multiple={picksMany(field)}
      placeholder={
        field.settings.placeholder ??
        t(
          source.kind === 'member' ? 'pick-member' : 'pick-record',
          source.kind === 'member' ? 'Pick a team member' : 'Pick a record',
        )
      }
      // Team members are few and filter in the list; other records are searched in core.
      onSearchChange={source.kind === 'member' ? undefined : setSearch}
      onValueChange={(next) => onChange(pickedValue(field, next))}
    />
  );
};

/** One field's value in the new ticket's form, by the input its type takes; null clears it. */
export const FieldInput = ({
  field,
  value,
  onChange,
}: {
  field: Field;
  value: TDataValue | undefined;
  onChange: (value: TDataValue) => void;
}) => {
  const { t } = useTranslation('frontline');
  const optionLabel = useOptionLabel();
  const options = field.options.map(({ value: option, label }) => ({ value: option, label }));
  const empty = t('empty', 'Empty');

  switch (kindOf(field)) {
    case 'records':
      return <RecordFieldInput field={field} value={value} onChange={onChange} />;
    case 'number':
      return (
        <Input.Number
          aria-label={field.label}
          value={typeof value === 'number' ? value : undefined}
          onChange={(next) => onChange(typeof next === 'number' ? next : null)}
        />
      );
    case 'date':
      return (
        <DateField
          value={textOf(value) || null}
          onSave={onChange}
          placeholder={t('set-date', 'Set a date')}
        />
      );
    case 'select':
      return (
        <PickerField
          label={field.label}
          placeholder={empty}
          display={<span className="truncate">{optionLabel(field, textOf(value))}</span>}
          options={options}
          value={textOf(value) ? [textOf(value)] : []}
          onValueChange={([next]) => onChange(next ?? null)}
          noneLabel={empty}
        />
      );
    case 'multiselect':
      return (
        <PickerField
          label={field.label}
          placeholder={empty}
          display={<Badges labels={textsOf(value).map((option) => optionLabel(field, option))} />}
          options={options}
          value={textsOf(value)}
          onValueChange={(next) => onChange(next.length > 0 ? next : null)}
          multiple
        />
      );
    case 'boolean':
      return (
        <Switch aria-label={field.label} checked={value === true} onCheckedChange={onChange} />
      );
    case 'textarea':
      return (
        <Textarea
          aria-label={field.label}
          value={textOf(value)}
          onChange={({ target }) => onChange(target.value || null)}
        />
      );
    default:
      return (
        <Input
          aria-label={field.label}
          value={textOf(value)}
          onChange={({ target }) => onChange(target.value || null)}
        />
      );
  }
};

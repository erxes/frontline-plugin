import { fieldRequired, fieldShows, groupApplies, isEmptyValue } from '@erxes/core-contract';
import { orpc as core } from '@erxes/core-contract/client';
import { useQuery } from '@tanstack/react-query';
import {
  PanelFormMore,
  PanelFormRow,
  PanelSection,
  type TDataValue,
  type TListFilterField,
  textOf,
  useFormat,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { TICKET_FIELDS } from '~/plugin.ts';
import { Badges } from '~/shared/Pickers.tsx';
import { type Field, ICONS, type Kind, kindOf, useOptionLabel, textsOf } from './fieldKinds.ts';
import { FieldInput } from './PropertyInputs.tsx';
import type { TicketRow } from './queries.ts';

/** The shown ticket fields core keeps, in order, with the pipelines each one's group shows on. */
export const useTicketFields = () => {
  const input = { recordType: TICKET_FIELDS };
  const fields = useQuery(core.dataFields.list.queryOptions({ input })).data?.data ?? [];
  const groups = useQuery(core.dataFieldGroups.list.queryOptions({ input })).data?.data ?? [];
  const byId = new Map(groups.map((group) => [group.id, group]));

  return fields
    .filter((field) => !field.settings.hidden && kindOf(field))
    .map((field) => ({ field, group: byId.get(field.groupId ?? '') }));
};

type Values = Record<string, TDataValue>;

/** Values by field id as core's conditions read them, by field key. */
const byKey = (fields: Field[], values: Values) =>
  Object.fromEntries(fields.map((field) => [field.key, values[field.id] ?? null]));

/** The fields a ticket of `pipelineId` shows. */
const usePipelineFields = (pipelineId: string) =>
  useTicketFields()
    .filter(({ group }) => groupApplies(group?.appliesTo ?? {}, { pipeline: [pipelineId] }))
    .map(({ field, group }) => ({ ...field, groupLabel: group?.label }));

/** A field's value as one line of text, or '' while it has none. */
const useValueText = () => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const optionLabel = useOptionLabel();

  return (field: Field, value: TDataValue | undefined) => {
    switch (kindOf(field)) {
      // A picked record's name needs a lookup a card doesn't run.
      case 'records':
        return '';
      case 'number':
        return typeof value === 'number' ? String(value) : '';
      case 'date':
        return typeof value === 'string' ? format.date(new Date(`${value}T00:00`)) : '';
      case 'select':
        return textOf(value) ? optionLabel(field, textOf(value)) : '';
      case 'multiselect':
        return textsOf(value)
          .map((option) => optionLabel(field, option))
          .join(', ');
      case 'boolean':
        return typeof value === 'boolean' ? (value ? t('yes', 'Yes') : t('no', 'No')) : '';
      default:
        return textOf(value);
    }
  };
};

/** The ticket's field values on its board card, three at most and the rest on hover. */
export const TicketPropertyBadges = ({ ticket }: { ticket: TicketRow }) => {
  const fields = usePipelineFields(ticket.pipelineId);
  const valueText = useValueText();

  const values = byKey(fields, ticket.propertiesData);

  const labels = fields.flatMap((field) => {
    const text = fieldShows(field.settings, values)
      ? valueText(field, ticket.propertiesData[field.id])
      : '';

    const label =
      field.groupLabel && field.groupLabel !== field.label
        ? `${field.groupLabel} / ${field.label}`
        : field.label;

    return text ? [`${label}: ${text}`] : [];
  });

  return labels.length > 0 ? <Badges labels={labels} max={3} /> : null;
};

/**
 * A new ticket's rows for the fields its pipeline shows and the create form asks for, each while
 * its `visibleWhen` and `hiddenWhen` show it by the values filled in so far. A change that hides a field drops its value,
 * and so on down the fields that read it, so a ticket keeps only what its form showed. A group
 * with a required field stands in the form, the others fold. Core refuses a required one left
 * empty.
 */
export const PropertyRows = ({
  pipelineId,
  values,
  submitted,
  onChange,
}: {
  pipelineId: string;
  values: Values;
  /** Save was tried, so an empty required field says so. */
  submitted: boolean;
  onChange: (values: Values) => void;
}) => {
  const { t } = useTranslation('frontline');

  const asked = usePipelineFields(pipelineId).filter(
    (field) => field.settings.showInCreate !== false,
  );

  const shownBy = (next: Values) =>
    asked.filter((field) => fieldShows(field.settings, byKey(asked, next)));

  const keptOf = (next: Values) => {
    const shown = new Set(shownBy(next).map((field) => field.id));

    return Object.fromEntries(Object.entries(next).filter(([key]) => shown.has(key)));
  };

  const set = (id: string, value: TDataValue) => {
    let next: Values = { ...values, [id]: value };
    let kept = keptOf(next);

    // Each pass drops at least one value, so this ends.
    while (Object.keys(kept).length < Object.keys(next).length) {
      next = kept;
      kept = keptOf(next);
    }

    onChange(kept);
  };

  const keys = byKey(asked, values);
  const required = (field: Field) => fieldRequired(field.settings, keys);
  const groups = Map.groupBy(shownBy(values), (field) => field.groupId);

  const rowsOf = (fields: Field[]) =>
    fields.map((field) => {
      const missing = required(field) && isEmptyValue(values[field.id]);

      return (
        <div key={field.id} data-required-empty={missing ? '' : undefined}>
          <PanelFormRow
            label={field.label}
            required={required(field)}
            error={submitted && missing ? t('field-needed', 'Fill this in.') : undefined}
          >
            <FieldInput
              field={field}
              value={values[field.id] ?? undefined}
              onChange={(value) => set(field.id, value)}
            />
          </PanelFormRow>
        </div>
      );
    });

  return Array.from(groups, ([id, fields]) => {
    const label = fields[0]?.groupLabel || t('ticket-additional-fields', 'Additional fields');

    return fields.some(required) ? (
      <PanelSection key={id ?? 'other'} nested title={label}>
        {rowsOf(fields)}
      </PanelSection>
    ) : (
      <PanelFormMore key={id ?? 'other'} label={`${label} · ${fields.length}`}>
        {rowsOf(fields)}
      </PanelFormMore>
    );
  });
};

const FILTER_TYPES = {
  text: 'text',
  textarea: 'text',
  number: 'number',
  date: 'date',
  boolean: 'boolean',
  select: 'select',
  multiselect: 'select',
} as const satisfies Partial<Record<Kind, TListFilterField['type']>>;

/** The filter bar's field for each ticket field, on the path the API compares it by. */
export const usePropertyFilterFields = (): TListFilterField[] =>
  useTicketFields().flatMap(({ field }) => {
    const kind = kindOf(field) ?? 'text';

    // A member's or relation's value is ids, which the filter bar can't name.
    if (kind === 'records') return [];

    return [
      {
        path: `subject.data.${field.key}`,
        label: field.label,
        type: FILTER_TYPES[kind],
        icon: ICONS[kind],
        ...(FILTER_TYPES[kind] === 'select'
          ? { options: field.options.map(({ value, label }) => ({ value, label })) }
          : {}),
      },
    ];
  });

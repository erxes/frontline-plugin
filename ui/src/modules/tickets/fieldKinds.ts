import { ticketOption } from '@frontline/api/conditions';
import { useTranslation } from 'react-i18next';
import type { DataExtensionField } from '@erxes/core-contract';
import {
  IconAlignLeft,
  IconArrowsLeftRight,
  IconCalendar,
  IconLetterCase,
  IconListCheck,
  IconNumber,
  IconSelect,
  IconToggleLeft,
  IconUserCircle,
} from '@tabler/icons-react';

export type Field = DataExtensionField;

/** How the ticket screens draw each type of core's Data Extensions fields; they draw no other. */
const KINDS = {
  text: 'text',
  email: 'text',
  phone: 'text',
  url: 'text',
  longText: 'textarea',
  number: 'number',
  percent: 'number',
  rating: 'number',
  date: 'date',
  boolean: 'boolean',
  select: 'select',
  multiSelect: 'multiselect',
  member: 'records',
  relation: 'records',
} as const;

export type Kind = (typeof KINDS)[keyof typeof KINDS];

const known = (type: string): type is keyof typeof KINDS => Object.hasOwn(KINDS, type);

export const kindOf = (field: Pick<Field, 'type'>): Kind | null =>
  known(field.type) ? KINDS[field.type] : null;

export const ICONS = {
  text: IconLetterCase,
  textarea: IconAlignLeft,
  number: IconNumber,
  date: IconCalendar,
  select: IconSelect,
  multiselect: IconListCheck,
  boolean: IconToggleLeft,
  records: IconArrowsLeftRight,
} satisfies Record<Kind, unknown>;

export const iconOf = (field: Pick<Field, 'type'>) =>
  field.type === 'member' ? IconUserCircle : ICONS[kindOf(field) ?? 'text'];

/** The strings a field value carries; a single value's array, or none. */
export const textsOf = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** A select option's label, by the value the ticket keeps. */
export const useOptionLabel = () => {
  const { t } = useTranslation('frontline');

  return (field: Field, option: string) =>
    ticketOption(field.options, option)?.label ??
    t('ticket-unknown-option', 'Unknown ({{value}})', { value: option });
};

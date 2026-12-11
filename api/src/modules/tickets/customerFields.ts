import { type DataExtensionField, groupApplies } from '@erxes/core-contract';
import { type TicketField, ticketFieldsOf } from './properties.ts';

/** How a customer's form draws each type of core's Data Extensions fields; it offers no other. */
const FORM_TYPES = {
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
} as const;

const isFormType = (type: string): type is keyof typeof FORM_TYPES =>
  Object.hasOwn(FORM_TYPES, type);

/**
 * Whether a customer fills the field in: it shows on create forms, and no role or data-model
 * right guards its value.
 */
const customerFills = ({ type, settings }: DataExtensionField) =>
  isFormType(type) &&
  !settings.hidden &&
  settings.showInCreate !== false &&
  !settings.readOnly &&
  !settings.visibleTo?.length &&
  !settings.editableBy?.length;

/** Core's ticket fields that a customer who files a ticket fills in. */
export const customerFieldsOf = async (orgId: string) =>
  (await ticketFieldsOf(orgId)).filter(customerFills);

/** The `fields` a ticket of pipeline `id` asks a customer for, with the rules that show them. */
export const formOf = (fields: TicketField[], id: string) =>
  fields.flatMap(({ type, appliesTo, settings, ...field }) =>
    isFormType(type) && groupApplies(appliesTo, { pipeline: [id] })
      ? [
          {
            id: field.id,
            key: field.key,
            label: field.label,
            description: field.description,
            type: FORM_TYPES[type],
            options: field.options.map(({ value, label }) => ({ value, label })),
            required: settings.required ?? false,
            visibleWhen: settings.visibleWhen ?? null,
            hiddenWhen: settings.hiddenWhen ?? null,
            requiredWhen: settings.requiredWhen ?? null,
          },
        ]
      : [],
  );

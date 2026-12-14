import { type DataExtensionField, groupApplies } from '@erxes/core-contract';
import type { JSONType } from 'zod';
import { ticketOption } from '../tickets/conditions.ts';
import { type TicketField, ticketFieldsOf } from '../tickets/properties.ts';
import { labelledOf, refuse, tickOf } from './shared.ts';

/**
 * Core's ticket fields, asked for only when the file has a Properties column. Fields are each
 * organisation's own, so they share one column, as a form's answers do.
 */
export const ticketFieldsFor = async (orgId: string, wanted: boolean) =>
  wanted ? ticketFieldsOf(orgId) : [];

const textOf = (value: JSONType): string => {
  if (Array.isArray(value)) return value.map(textOf).join(', ');

  if (typeof value === 'boolean') return value ? 'yes' : 'no';

  return typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value);
};

/** A ticket's field values as `Label: value` items. */
export const propertyCells = (fields: DataExtensionField[], values: Record<string, JSONType>) =>
  fields.flatMap((field) => {
    const value = values[field.id];

    return value === undefined || value === null ? [] : [`${field.label}: ${textOf(value)}`];
  });

const NUMBER_TYPES: ReadonlySet<string> = new Set(['number', 'percent', 'rating']);

/** One field's value from its text, by the field's type; empty clears it. Core checks the rest. */
const valueOf = (field: DataExtensionField, text: string): JSONType => {
  if (!text) return null;

  if (NUMBER_TYPES.has(field.type)) {
    const number = Number(text);

    if (Number.isNaN(number)) throw refuse(`${field.label} is a number, not ${text}`);

    return number;
  }

  if (field.type === 'boolean') return tickOf(text, field.label);

  const option = (raw: string) => ticketOption(field.options, raw)?.value ?? raw;

  if (field.type === 'select') return option(text);

  if (field.type === 'multiSelect') return text.split(/,\s*/).filter(Boolean).map(option);

  return field.type === 'textList' ? text.split(/,\s*/).filter(Boolean) : text;
};

/**
 * A Properties cell as a patch of the values of the fields `pipelineId` shows, for core's
 * `dataValues.check`, so two pipelines' fields with one label don't mix.
 */
export const propertyPatchOf = (cell: string, fields: TicketField[], pipelineId: string) =>
  Object.fromEntries(
    labelledOf(
      cell,
      fields.filter((field) => groupApplies(field.appliesTo, { pipeline: [pipelineId] })),
    ).map(({ item, text }) => [item.id, valueOf(item, text)]),
  );

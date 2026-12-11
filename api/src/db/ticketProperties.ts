import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, text } from 'drizzle-orm/pg-core';
import { id, stamps, table } from './table.ts';

const PROPERTY_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'select',
  'multiselect',
  'boolean',
] as const;

/**
 * Retired: ticket fields are core's Data Extensions fields on `frontline.ticket` now, and no code
 * reads these rows (the "`/frontline/settings/ticket-properties` and
 * `frontline_ticket_properties`" row in DECISIONS.md).
 */
export const ticketProperties = table(
  'ticket_properties',
  {
    id: id(),
    orgId: text().notNull(),
    label: text().notNull(),
    description: text(),
    type: text({ enum: PROPERTY_TYPES }).notNull(),
    /** The choices of a `select` or `multiselect`. */
    options: text()
      .array()
      .notNull()
      .default(sql`'{}'`),
    isRequired: boolean().notNull().default(false),
    pipelineIds: text()
      .array()
      .notNull()
      .default(sql`'{}'`),
    order: integer().notNull().default(0),
    ...stamps(),
  },
  (t) => [
    index('frontline_ticket_properties_org_order_idx').on(t.orgId, t.order),
    check(
      'frontline_ticket_properties_type_check',
      sql`${t.type} in ('text', 'textarea', 'number', 'date', 'select', 'multiselect', 'boolean')`,
    ),
  ],
);

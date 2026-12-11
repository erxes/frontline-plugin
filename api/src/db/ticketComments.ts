import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, index, text, timestamp } from 'drizzle-orm/pg-core';
import { id, table } from './table.ts';
import { tickets } from './tickets.ts';

/**
 * What a member and the ticket's customer write each other on it, and, with `isPublic`, what
 * anyone reads beside a public ticket, from the team or any customer of its pipeline's portals.
 * The team's own notes stay in core's Activity tab, which customers never see.
 */
export const ticketComments = table(
  'ticket_comments',
  {
    id: id(),
    orgId: text().notNull(),
    ticketId: text().notNull(),
    body: text().notNull(),
    /** The core user who wrote it, or null for a customer's. */
    createdBy: text(),
    /** The customer who wrote it. */
    customerId: text(),
    /** Their first name, as everyone reads it; null once core deletes them. */
    customerName: text(),
    /** Anyone reads it while the ticket shows publicly; else only the team and its customer. */
    isPublic: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'frontline_ticket_comments_ticket_fkey',
      columns: [t.ticketId],
      foreignColumns: [tickets.id],
    }).onDelete('cascade'),
    index('frontline_ticket_comments_org_ticket_created_idx').on(t.orgId, t.ticketId, t.createdAt),
    check(
      'frontline_ticket_comments_author_check',
      sql`(${t.createdBy} is null) <> (${t.customerId} is null)`,
    ),
  ],
);

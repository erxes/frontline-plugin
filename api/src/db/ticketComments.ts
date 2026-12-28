import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { messages } from './inbox.ts';
import { id, type StoredFile, table } from './table.ts';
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
    /** The files that came or went with it by mail. */
    attachments: jsonb().$type<StoredFile[]>().notNull().default([]),
    /** The inbox message of the mail it came in or went out as, or null for one never mailed. */
    messageId: text(),
    /** The core user who wrote it, or null for a customer's, or for a mail a bot sent. */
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
    foreignKey({
      name: 'frontline_ticket_comments_message_fkey',
      columns: [t.messageId],
      foreignColumns: [messages.id],
    }).onDelete('set null'),
    // A mail is on a ticket once.
    uniqueIndex('frontline_ticket_comments_org_message_key').on(t.orgId, t.messageId),
    index('frontline_ticket_comments_org_ticket_created_idx').on(t.orgId, t.ticketId, t.createdAt),
    check(
      'frontline_ticket_comments_author_check',
      sql`${t.createdBy} is null or ${t.customerId} is null`,
    ),
  ],
);

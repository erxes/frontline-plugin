import { sql } from 'drizzle-orm';
import { check, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { table } from './table.ts';

export const AVAILABILITIES = ['available', 'away'] as const;

/**
 * Whether a member takes conversations now. Auto-assignment and reassignment pass over one who
 * is away; a member with no row is available.
 */
export const memberAvailability = table(
  'member_availability',
  {
    orgId: text().notNull(),
    /** A core user id. */
    userId: text().notNull(),
    status: text({ enum: AVAILABILITIES }).notNull(),
    changedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'frontline_member_availability_pkey', columns: [t.orgId, t.userId] }),
    check('frontline_member_availability_status_check', sql`${t.status} in ('available', 'away')`),
  ],
);

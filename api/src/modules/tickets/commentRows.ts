import { and, count, eq, getTableName, type SQL, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import type { Tx } from '#/db/client.ts';
import { ticketComments } from '#/db/ticketComments.ts';
import { tickets } from '#/db/tickets.ts';
import { firstPageCount, orderOf } from '../paging.ts';

/** A comment as people outside read it: no member's or customer's id. */
export const ShownComment = createSelectSchema(ticketComments)
  .pick({ id: true, body: true, isPublic: true })
  .extend({
    createdAt: z.union([z.date(), z.string()]),
    /** From the organisation, not a customer. */
    byTeam: z.boolean(),
    /** The customer's first name, or null for the team's or an unknown one. */
    name: z.string().nullable(),
  });

type ShownComment = {
  id: string;
  body: string;
  isPublic: boolean;
  createdAt: string;
  byTeam: boolean;
  name: string | null;
};

/** The subqueries name the table again, so a query of comments can hold them too. */
const ofTicket = sql`${sql.identifier(getTableName(ticketComments))} said
  where said.ticket_id = ${tickets}.id`;

const PUBLIC = sql`and said.is_public`;

const latest = (only: SQL) => sql<ShownComment[]>`coalesce((
  select jsonb_agg(jsonb_build_object(
    'id', id, 'body', body, 'isPublic', is_public, 'createdAt', created_at,
    'byTeam', customer_id is null, 'name', customer_name
  ) order by created_at, id)
  from (select * from ${ofTicket} ${only} order by said.created_at desc, said.id desc limit 100) as last
), '[]'::jsonb)`;

/**
 * The last 100 comments on a ticket, oldest first, as its customer reads them: only
 * `frontline_ticket_comments`, never core's notes, which are the team's own.
 */
export const commentsOf = latest(sql``);

/** The ones anyone reads. */
export const publicCommentsOf = latest(PUBLIC);

/** How many comments anyone reads on a ticket. */
export const publicCommentCount = sql<number>`(select count(*)::int from ${ofTicket} ${PUBLIC})`;

const order = orderOf(ticketComments, ticketComments.createdAt, true);

export const shownColumns = {
  id: ticketComments.id,
  body: ticketComments.body,
  isPublic: ticketComments.isPublic,
  createdAt: ticketComments.createdAt,
  byTeam: sql<boolean>`${ticketComments.customerId} is null`,
  name: ticketComments.customerName,
};

/** A ticket's comments, oldest first, `limit` at a time, with how many: the public ones, or `all`. */
export const commentPage = async <More extends Record<string, SQL>>(
  tx: Tx,
  ticketId: string,
  { cursor, limit, all = false }: { cursor?: string; limit: number; all?: boolean },
  more: More,
) => {
  const shown = and(
    eq(ticketComments.ticketId, ticketId),
    all ? undefined : eq(ticketComments.isPublic, true),
  );

  const rows = await tx
    .select({ ...shownColumns, ...more })
    .from(ticketComments)
    .where(and(shown, order.after(cursor)))
    .orderBy(...order.orderBy)
    .limit(limit + 1);

  const { items, nextCursor } = await order.page(tx, rows, limit);

  const totalCount = await firstPageCount(cursor, () =>
    tx.select({ value: count() }).from(ticketComments).where(shown),
  );

  return { comments: items, nextCursor, totalCount };
};

import { and, eq, sql } from 'drizzle-orm';
import { pipelines, pipelineStatuses, tickets } from '#/db/tickets.ts';

/** Whether anyone reads the ticket in its pipeline's public list, joined to its pipeline and status. */
export const shownPublicly = and(
  eq(pipelines.publicTickets, true),
  eq(pipelines.visibility, 'public'),
  eq(pipelineStatuses.visibilityType, 'public'),
  eq(tickets.isPublic, true),
  eq(tickets.state, 'active'),
);

/** Whether the ticket has `number`, as a person types it: in any case, with or without a `#`. */
export const numbered = (number: string) =>
  sql`lower(${tickets.number}) = ${number.trim().replace(/^#\s*/, '').toLowerCase()}`;

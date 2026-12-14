import { ORPCError } from '@orpc/server';
import { and, eq, type SQL, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { config } from '#/config.ts';
import { fileIdOf } from '#/coreFile.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { StoredFile } from '#/db/table.ts';
import { pipelines, pipelineStatuses, tickets } from '#/db/tickets.ts';
import { logger } from '#/logger.ts';
import { commentsOf, ShownComment } from '../tickets/commentRows.ts';
import { customerFieldsOf } from '../tickets/customerFields.ts';
import { descriptionText } from '../tickets/description.ts';
import type { TicketField } from '../tickets/properties.ts';
import { valuesOf } from '../tickets/shownFields.ts';
import { shownPublicly } from '../tickets/shownPublicly.ts';
import { signToken } from '../tokens.ts';
import type { Customer } from './customer.ts';

/** The pipelines whose tickets the portal's customers file and follow. */
export const onPortal = (portalId: string) => sql`${portalId} = any(${pipelines.portalIds})`;

/** A ticket as its customer reads it: none of the team's ids or other fields. */
export const Ticket = createSelectSchema(tickets)
  .pick({
    id: true,
    number: true,
    name: true,
    description: true,
    pipelineId: true,
    statusChangedAt: true,
    createdAt: true,
  })
  .extend({
    pipeline: z.string(),
    status: z.string(),
    statusType: z.number(),
    statusColor: z.string(),
    /** Whether everyone reads it in the public list. */
    isPublic: z.boolean(),
    /** Each file's address opens for a day; ask for the ticket again after. */
    attachments: z.array(StoredFile),
    fields: z.array(
      z.object({ id: z.string(), label: z.string(), type: z.string(), value: z.unknown() }),
    ),
    /** What the team and customers wrote on it, oldest first. */
    comments: z.array(ShownComment),
  });

/** The fields a customer reads on their tickets, or none while core can't answer. */
export const shownFields = (orgId: string) =>
  customerFieldsOf(orgId).catch((error: unknown) => {
    logger.warn({ err: error, orgId }, 'ticket fields unavailable for a customer');

    return [];
  });

/** The customer's active tickets in the pipelines their portal is on. */
export const own = ({ portalId, customerId }: Customer, more?: SQL) =>
  and(eq(tickets.customerId, customerId), eq(tickets.state, 'active'), onPortal(portalId), more);

/**
 * The active tickets `customer`, or a visitor, reads, joined to their pipeline and status:
 * `mine`, their own, and `read`, with the public ones.
 */
export const readableBy = (customer: Customer | null) => {
  // A ticket with no customer is nobody's own.
  const mine = sql<boolean>`(${tickets.customerId} is not distinct from ${customer?.customerId ?? ''} and ${tickets.state} = 'active')`;

  return { mine, read: sql`(${mine} or (${shownPublicly}))` };
};

/** Tickets as `Ticket`, with `fields` and `comments`. Callers narrow them. */
export const ticketRows = (tx: Tx, fields: TicketField[], comments = commentsOf) =>
  tx
    .select({
      id: tickets.id,
      number: tickets.number,
      name: tickets.name,
      description: tickets.description,
      pipelineId: tickets.pipelineId,
      pipeline: pipelines.name,
      status: pipelineStatuses.name,
      statusType: pipelineStatuses.type,
      statusColor: pipelineStatuses.color,
      statusChangedAt: tickets.statusChangedAt,
      createdAt: tickets.createdAt,
      isPublic: sql<boolean>`(${shownPublicly})`,
      attachments: tickets.attachments,
      fields: valuesOf(fields),
      comments,
    })
    .from(tickets)
    .innerJoin(pipelines, eq(pipelines.id, tickets.pipelineId))
    .innerJoin(pipelineStatuses, eq(pipelineStatuses.id, tickets.statusId));

/**
 * The ticket with its description as text, since a member's editor keeps blocks, and its files
 * where the customer opens them, since core's are for members only.
 */
export const readable = async (
  orgId: string,
  ticket: Awaited<ReturnType<typeof ticketRows>>[number],
) => ({
  ...ticket,
  description: descriptionText(ticket.description),
  attachments: await Promise.all(
    ticket.attachments.map(async (file) => {
      const id = fileIdOf(file.url);

      if (!id) return file;

      const token = await signToken('ticket files', { orgId, id }, '1d');

      return { ...file, url: `${config.publicUrl}/portal/v1/files/${token}` };
    }),
  ),
});

/** The customer's ticket `id`, or NOT_FOUND. */
export const ticketOf = async (customer: Customer, id: string) => {
  const fields = await shownFields(customer.orgId);

  const [ticket] = await withOrg(customer.orgId, (tx) =>
    ticketRows(tx, fields).where(own(customer, eq(tickets.id, id))),
  );

  if (!ticket) throw new ORPCError('NOT_FOUND', { message: 'No such ticket' });

  return readable(customer.orgId, ticket);
};

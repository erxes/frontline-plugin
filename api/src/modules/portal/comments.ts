import { ORPCError } from '@orpc/server';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { core } from '#/core.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { ticketComments } from '#/db/ticketComments.ts';
import { pipelines, pipelineStatuses, tickets } from '#/db/tickets.ts';
import { logger } from '#/logger.ts';
import { PageInput, PageOutput } from '../paging.ts';
import { commentPage, ShownComment, shownColumns } from '../tickets/commentRows.ts';
import { CommentBody } from '../tickets/comments.ts';
import { publishCustomerReplied } from '../tickets/events.ts';
import { signalTickets } from '../tickets/shared.ts';
import { shownPublicly } from '../tickets/shownPublicly.ts';
import { asCustomer, atPortal, type Customer, customerOf } from './customer.ts';
import { onPortal, readableBy } from './rows.ts';

const Comment = ShownComment.extend({
  /** Whether the signed-in customer wrote it, and may take it back. */
  mine: z.boolean(),
});

/** The ticket `id` that `customer`, or a visitor, reads at the portal, or NOT_FOUND. */
const readTicket = async (tx: Tx, portalId: string, customer: Customer | null, id: string) => {
  const { mine, read } = readableBy(customer);

  const [ticket] = await tx
    .select({
      id: tickets.id,
      customerId: tickets.customerId,
      mine,
      isPublic: sql<boolean>`(${shownPublicly})`,
      customerComments: pipelines.customerComments,
    })
    .from(tickets)
    .innerJoin(pipelines, eq(pipelines.id, tickets.pipelineId))
    .innerJoin(pipelineStatuses, eq(pipelineStatuses.id, tickets.statusId))
    .where(and(eq(tickets.id, id), onPortal(portalId), read));

  if (!ticket) throw new ORPCError('NOT_FOUND', { message: 'No such ticket' });

  return ticket;
};

/** What's written on a ticket: to its customer all of it, to anyone else what is public. */
export const portalComments = atPortal
  .route({
    method: 'GET',
    path: '/tickets/{id}/comments',
    summary: 'List the comments on a ticket, oldest first, a page at a time',
  })
  .input(z.object({ ...PageInput, limit: PageInput.limit.default(20), id: z.string().max(100) }))
  .output(z.object({ comments: z.array(Comment), ...PageOutput }))
  .handler(async ({ input: { id, ...page }, context: { call } }) => {
    const customer = await customerOf(call);

    return withOrg(call.orgId, async (tx) => {
      const ticket = await readTicket(tx, call.portalId, customer, id);

      return commentPage(
        tx,
        id,
        { ...page, all: ticket.mine },
        {
          mine: sql<boolean>`coalesce(${ticketComments.customerId} = ${customer?.customerId ?? null}, false)`,
        },
      );
    });
  });

/** The customer's first name, the only one everyone reads, or null while core can't say. */
const firstNameOf = async ({ orgId, customerId }: Customer) => {
  try {
    return (await core.forOrg(orgId).customers.get({ id: customerId })).firstName?.trim() || null;
  } catch (error) {
    logger.warn({ err: error, orgId }, 'a commenting customer has no name');

    return null;
  }
};

/**
 * The customer comments on a ticket they read. On a public one everyone reads it; on their own
 * that isn't, only the team does, whatever the ticket shows later. The ticket's people hear of
 * its own customer's.
 */
const create = asCustomer
  .route({
    method: 'POST',
    path: '/me/comments',
    successStatus: 201,
    summary: "Comment on a public ticket, anyone's, or on the customer's own",
  })
  .input(z.object({ ticketId: z.string().max(100), body: CommentBody }))
  .output(Comment)
  .handler(async ({ input: { ticketId, body }, context: { customer } }) => {
    const { orgId, portalId, customerId } = customer;
    const customerName = await firstNameOf(customer);

    return withOrg(orgId, async (tx) => {
      const ticket = await readTicket(tx, portalId, customer, ticketId);

      if (!ticket.customerComments)
        throw new ORPCError('FORBIDDEN', { message: 'Comments are off here' });

      const [comment] = await tx
        .insert(ticketComments)
        .values({ orgId, ticketId, body, customerId, customerName, isPublic: ticket.isPublic })
        .returning(shownColumns);

      if (!comment) throw new ORPCError('INTERNAL_SERVER_ERROR');

      if (ticket.mine) await publishCustomerReplied(tx, orgId, { ticketId, customerId });

      await signalTickets(tx, customer, [ticket]);

      return { ...comment, mine: true };
    });
  });

/** The customer takes back a comment of theirs. */
const remove = asCustomer
  .route({
    method: 'DELETE',
    path: '/me/comments/{id}',
    summary: 'Take back a comment the customer wrote',
  })
  .input(z.object({ id: z.string().max(100) }))
  .output(z.object({ id: z.string() }))
  .handler(({ input: { id }, context: { customer } }) =>
    withOrg(customer.orgId, async (tx) => {
      const [comment] = await tx
        .delete(ticketComments)
        .where(and(eq(ticketComments.id, id), eq(ticketComments.customerId, customer.customerId)))
        .returning({ ticketId: ticketComments.ticketId });

      if (!comment) throw new ORPCError('NOT_FOUND', { message: 'No such comment of yours' });

      await signalTickets(
        tx,
        customer,
        await tx
          .select({ id: tickets.id, customerId: tickets.customerId })
          .from(tickets)
          .where(eq(tickets.id, comment.ticketId)),
      );

      return { id };
    }),
  );

export const commentProcedures = { create, remove };

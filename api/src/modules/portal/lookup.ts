import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withOrg } from '#/db/client.ts';
import { pipelines, pipelineStatuses, tickets } from '#/db/tickets.ts';
import { publicCommentsOf } from '../tickets/commentRows.ts';
import { pickedFields } from '../tickets/public.ts';
import { numbered } from '../tickets/shownPublicly.ts';
import { atPortal, customerOf } from './customer.ts';
import { onPortal, readable, readableBy, shownFields, Ticket, ticketRows } from './rows.ts';

const Found = Ticket.extend({
  /** Whether the signed-in customer filed it, so it shows all of itself. */
  mine: z.boolean(),
});

/**
 * The tickets with a number, which each pipeline gives once: the caller's own in full, and public
 * ones as their public list shows them. Any other looks as if it isn't there.
 */
export const lookUp = atPortal
  .route({
    method: 'GET',
    path: '/tickets',
    summary: "Look up a ticket by its number: the signed-in customer's own, or a public one",
  })
  .input(z.object({ number: z.string().trim().min(1, 'Give a ticket number').max(100) }))
  .output(z.object({ tickets: z.array(Found) }))
  .handler(async ({ input: { number }, context: { call } }) => {
    const { orgId, portalId } = call;
    const customer = await customerOf(call);
    const { mine, read } = readableBy(customer);

    const found = await withOrg(orgId, (tx) =>
      tx
        .select({
          id: tickets.id,
          mine,
          pipelineId: pipelines.id,
          publicFieldIds: pipelines.publicFieldIds,
        })
        .from(tickets)
        .innerJoin(pipelines, eq(pipelines.id, tickets.pipelineId))
        .innerJoin(pipelineStatuses, eq(pipelineStatuses.id, tickets.statusId))
        .where(and(onPortal(portalId), numbered(number), read))
        .limit(20),
    );

    const shown = await Promise.all(
      found.map(async (ticket) => {
        const fields = ticket.mine
          ? await shownFields(orgId)
          : await pickedFields(orgId, { ...ticket, id: ticket.pipelineId });

        const [row] = await withOrg(orgId, (tx) =>
          ticketRows(tx, fields, ticket.mine ? undefined : publicCommentsOf).where(
            and(eq(tickets.id, ticket.id), read),
          ),
        );

        return row ? [{ ...(await readable(orgId, row)), mine: ticket.mine }] : [];
      }),
    );

    return { tickets: shown.flat() };
  });

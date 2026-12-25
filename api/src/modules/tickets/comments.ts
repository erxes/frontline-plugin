import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, asc, eq, getTableColumns, isNotNull, or, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import type { Tx } from '#/db/client.ts';
import { ticketComments } from '#/db/ticketComments.ts';
import { pipelines, pipelineStatuses, tickets } from '#/db/tickets.ts';
import { reads, writes } from '#/orpc.ts';
import { refuseSupport } from '../support.ts';
import { seenTicket, signalTickets, ticketsFor } from './shared.ts';
import { shownPublicly } from './shownPublicly.ts';

/** What one comment may say. */
export const CommentBody = z.string().trim().min(1, 'Write a comment').max(5000);

/** The row without `org_id`, which the caller already knows. */
const { orgId, ...commentColumns } = getTableColumns(ticketComments);

/** The row, with whether the caller may remove it, which the query selects. */
const Comment = createSelectSchema(ticketComments)
  .omit({ orgId: true })
  .extend({ canRemove: z.boolean() });

/**
 * The ticket the caller may change, as `signalTickets` takes it, so the customer's tab refetches.
 * NOT_FOUND when they don't see it.
 */
const changeable = async (tx: Tx, member: PluginMember, ticketId: string) => {
  await ticketsFor(tx, member, [ticketId]);

  return tx
    .select({ id: tickets.id, customerId: tickets.customerId })
    .from(tickets)
    .where(eq(tickets.id, ticketId));
};

/** The comments `member` may remove: their own, and any customer's. */
const removable = (member: PluginMember) =>
  or(eq(ticketComments.createdBy, member.userId), isNotNull(ticketComments.customerId));

/** Whether anyone reads the ticket `id` in its pipeline's public list. */
const isShownPublicly = async (tx: Tx, id: string) => {
  const [shown] = await tx
    .select({ id: tickets.id })
    .from(tickets)
    .innerJoin(pipelines, eq(pipelines.id, tickets.pipelineId))
    .innerJoin(pipelineStatuses, eq(pipelineStatuses.id, tickets.statusId))
    .where(and(eq(tickets.id, id), shownPublicly));

  return Boolean(shown);
};

/** What the team and customers wrote on the ticket, oldest first. NOT_FOUND when the caller doesn't see it. */
const comments = reads(PERMISSIONS.channelView)
  .route({ summary: 'List what the team and customers wrote on a ticket, oldest first' })
  .input(z.object({ ticketId: z.string() }))
  .output(z.array(Comment))
  .handler(async ({ input: { ticketId }, context: { tx, member } }) => {
    const { canEdit } = await seenTicket(tx, member, ticketId);

    return tx
      .select({
        ...commentColumns,
        canRemove: sql<boolean>`${canEdit} and ${removable(member)}`,
      })
      .from(ticketComments)
      .where(eq(ticketComments.ticketId, ticketId))
      .orderBy(asc(ticketComments.createdAt), asc(ticketComments.id));
  });

/**
 * Writes to the ticket's customer, as any member who may change the ticket can; their messenger's
 * ticket tab shows it at once. With `isPublic`, everyone who reads the public ticket reads it.
 */
const addComment = writes(PERMISSIONS.channelView)
  .route({
    summary:
      "Write to a ticket's customer, shown at once in their messenger ticket tab, or to everyone who reads the public ticket",
  })
  .input(
    z.object({ ticketId: z.string(), body: CommentBody, isPublic: z.boolean().default(false) }),
  )
  .output(Comment)
  .handler(async ({ input: { ticketId, body, isPublic }, context: { tx, member } }) => {
    refuseSupport(member);

    const ticket = await changeable(tx, member, ticketId);

    if (isPublic && !(await isShownPublicly(tx, ticketId)))
      throw new ORPCError('BAD_REQUEST', { message: 'Show the ticket publicly first' });

    const [comment] = await tx
      .insert(ticketComments)
      .values({ orgId: member.orgId, ticketId, body, isPublic, createdBy: member.userId })
      .returning(commentColumns);

    if (!comment) throw new ORPCError('INTERNAL_SERVER_ERROR');

    await signalTickets(tx, member, ticket);

    return { ...comment, canRemove: true };
  });

/** Removes a comment the caller wrote, or a customer's, for everyone who read it. */
const removeComment = writes(PERMISSIONS.channelView)
  .route({ summary: 'Delete a comment you or a customer wrote, for everyone who read it' })
  .input(z.object({ id: z.string() }))
  .output(z.object({ id: z.string() }))
  .handler(async ({ input: { id }, context: { tx, member } }) => {
    const [comment] = await tx
      .select({ ticketId: ticketComments.ticketId })
      .from(ticketComments)
      .where(and(eq(ticketComments.id, id), removable(member)));

    if (!comment) throw new ORPCError('NOT_FOUND', { message: 'No such comment you can remove' });

    const ticket = await changeable(tx, member, comment.ticketId);

    await tx.delete(ticketComments).where(eq(ticketComments.id, id));
    await signalTickets(tx, member, ticket);

    return { id };
  });

export const commentProcedures = { comments, addComment, removeComment };

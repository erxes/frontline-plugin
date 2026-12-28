import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, asc, eq, getTableColumns, isNotNull, or, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import type { Tx } from '#/db/client.ts';
import { DELIVERY_STATUSES, messages } from '#/db/inbox.ts';
import { Attachment, StoredFile } from '#/db/table.ts';
import { ticketComments } from '#/db/ticketComments.ts';
import { pipelines, pipelineStatuses, tickets } from '#/db/tickets.ts';
import { reads, readsWithCore, writes, writesWithCore } from '#/orpc.ts';
import { messageColumns } from '../inbox/post.ts';
import { refuseSupport } from '../support.ts';
import { markAnswered } from './mail.ts';
import { mailAnswer, mailTarget } from './mailAnswer.ts';
import { seenTicket, signalTickets, ticketsFor } from './shared.ts';
import { shownPublicly } from './shownPublicly.ts';

/** What one comment may say. */
export const CommentBody = z.string().trim().min(1, 'Write a comment').max(5000);

/** The row without `org_id`, which the caller already knows. */
const { orgId, ...commentColumns } = getTableColumns(ticketComments);

/** The row, with whether the caller may remove it and how its mail fares, which the query selects. */
const Comment = createSelectSchema(ticketComments, { attachments: () => z.array(StoredFile) })
  .omit({ orgId: true })
  .extend({
    canRemove: z.boolean(),
    /** The delivery of the mail it went out as; null for a customer's, or one never mailed. */
    deliveryStatus: z.enum(DELIVERY_STATUSES).nullable(),
  });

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
        deliveryStatus: messageColumns.deliveryStatus,
      })
      .from(ticketComments)
      .leftJoin(messages, eq(messages.id, ticketComments.messageId))
      .where(eq(ticketComments.ticketId, ticketId))
      .orderBy(asc(ticketComments.createdAt), asc(ticketComments.id));
  });

/** Where a comment on the ticket goes as mail (`mailTarget`), for the box to say so beforehand. */
const mailAddress = readsWithCore(
  PERMISSIONS.channelView,
  z.object({ ticketId: z.string() }),
  (member, { ticketId }) => mailTarget(member, ticketId),
)
  .route({
    summary:
      "Get the addresses a comment on a ticket is mailed from and to; null when no mailbox feeds the ticket's pipeline",
  })
  .output(z.object({ from: z.string(), to: z.string().nullable() }).nullable())
  .handler(({ context: { fromCore } }) => fromCore);

/**
 * Writes to the ticket's customer, as any member who may change the ticket can; their messenger's
 * ticket tab shows it at once, and it is mailed when a mailbox feeds the ticket's pipeline
 * (`mailTarget`), which is what carries `attachments`. With `isPublic`, everyone who reads the
 * public ticket reads it.
 */
const addComment = writesWithCore(
  PERMISSIONS.channelView,
  z.object({
    ticketId: z.string(),
    body: CommentBody,
    isPublic: z.boolean().default(false),
    attachments: z.array(Attachment).max(20).default([]),
  }),
  (member, { ticketId }) => {
    // Before the lookup, so erxes support learns nothing of the ticket and core is not asked.
    refuseSupport(member);

    return mailTarget(member, ticketId);
  },
)
  .route({
    summary:
      "Write to a ticket's customer, shown at once in their messenger ticket tab and mailed when the pipeline has a mailbox, or to everyone who reads the public ticket",
  })
  .output(Comment)
  .handler(async ({ input, context: { tx, member, fromCore: target } }) => {
    const { ticketId, body, isPublic, attachments } = input;

    const ticket = await changeable(tx, member, ticketId);

    if (isPublic && !(await isShownPublicly(tx, ticketId)))
      throw new ORPCError('BAD_REQUEST', { message: 'Show the ticket publicly first' });

    if (attachments.length > 0 && !target?.to)
      throw new ORPCError('BAD_REQUEST', { message: 'Files go with an email only' });

    const mailed = target?.to
      ? await mailAnswer(tx, member, { ...target, to: target.to }, { content: body, attachments })
      : null;

    const [comment] = await tx
      .insert(ticketComments)
      .values({
        orgId: member.orgId,
        ticketId,
        body,
        isPublic,
        attachments,
        messageId: mailed?.messageId,
        createdBy: member.userId,
      })
      .returning(commentColumns);

    if (!comment) throw new ORPCError('INTERNAL_SERVER_ERROR');

    if (mailed) await markAnswered(tx, ticketId, member.userId);

    await signalTickets(tx, member, ticket);

    return { ...comment, canRemove: true, deliveryStatus: mailed && ('queued' as const) };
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

export const commentProcedures = { comments, mailAddress, addComment, removeComment };

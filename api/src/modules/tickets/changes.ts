import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { createUpdateSchema } from 'drizzle-zod';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import type { Tx } from '#/db/client.ts';
import { channelMembers } from '#/db/schema.ts';
import { pipelineStatuses, tickets } from '#/db/tickets.ts';
import { writes } from '#/orpc.ts';
import { membership } from '../channels/access.ts';
import { Ids } from '../fields.ts';
import { pipelineFor } from '../pipelines/pipelines.ts';
import { assertDestinations, statusRights, ticketVisible } from '../pipelines/rights.ts';
import { assertTags, TagChange } from '../tags/tags.ts';
import { assertTeam } from '../teams/teams.ts';
import { refreshSla } from './sla.ts';
import { auditRemoved, changeEvents, publish, snapshot } from './events.ts';
import {
  DATES_OUT_OF_ORDER,
  datesInOrder,
  firstStatusOf,
  nextNumbers,
  refine,
  signalTickets,
  Ticket,
  seenTicket,
  ticketsById,
  ticketsFor,
} from './shared.ts';

/** A ticket as a change reads it before it moves. */
type TicketRow = { id: string; pipelineId: string };

/** What a change sets on tickets; a field left out stays. */
const Changes = createUpdateSchema(tickets, refine).pick({
  name: true,
  description: true,
  priority: true,
  assigneeId: true,
  assignedMemberIds: true,
  subscribedUserIds: true,
  tagIds: true,
  branchId: true,
  departmentId: true,
  customerId: true,
  companyId: true,
  startDate: true,
  targetDate: true,
  attachments: true,
  isPublic: true,
  state: true,
  statusId: true,
  pipelineId: true,
});

type Change = z.infer<typeof Changes> & {
  /** The ticket's custom field values as core checked them, in place of the old ones. */
  properties?: (typeof tickets.$inferSelect)['propertiesData'];
};

/** Refuses tags, branches and departments that don't exist, so a ticket names only real ones. */
export const assertLinks = async (
  tx: Tx,
  { tagIds, branchId, departmentId }: Pick<Change, 'tagIds' | 'branchId' | 'departmentId'>,
) => {
  await assertTags(tx, 'ticket', tagIds ?? []);
  await assertTeam(tx, 'branch', branchId);
  await assertTeam(tx, 'department', departmentId);
};

/**
 * Refuses a change the tickets' statuses keep from `member`: their fields while
 * `canEditMemberIds` leaves them out, a move while `canMoveMemberIds` does, and a move into a
 * private status they aren't in. The channel's admins pass.
 */
const assertRights = async (
  tx: Tx,
  member: PluginMember,
  ids: string[],
  { edits, moves, statusId }: { edits: boolean; moves: boolean; statusId?: string },
) => {
  const rights = statusRights(member);

  const held = await tx
    .select({ name: pipelineStatuses.name, canEdit: rights.canEdit, canMove: rights.canMove })
    .from(tickets)
    .innerJoin(pipelineStatuses, eq(pipelineStatuses.id, tickets.statusId))
    .leftJoin(channelMembers, membership(member, tickets.channelId))
    .where(inArray(tickets.id, ids));

  const uneditable = edits && held.find((row) => !row.canEdit);
  const unmovable = moves && held.find((row) => !row.canMove);

  if (uneditable)
    throw new ORPCError('FORBIDDEN', {
      message: `Only the members ${uneditable.name} lists may edit its tickets`,
    });

  if (unmovable)
    throw new ORPCError('FORBIDDEN', {
      message: `Only the members ${unmovable.name} lists may move its tickets`,
    });

  if (statusId && moves) await assertDestinations(tx, member, [statusId]);
};

const current = alias(pipelineStatuses, 'current_status');

/** `values[i]` for the i-th of `ids`, as one CASE over the ticket id. */
const byTicket = (ids: string[], values: (string | null)[]) =>
  sql`case ${tickets.id} ${sql.join(
    ids.map((id, index) => sql`when ${id} then ${values[index] ?? null}`),
    sql` `,
  )} end`;

/**
 * Moves tickets to another pipeline the caller belongs to, each to the first status of the
 * stage it is in, with the next numbers of that pipeline.
 */
const moveToPipeline = async (
  tx: Tx,
  member: PluginMember,
  rows: TicketRow[],
  pipelineId: string,
) => {
  const target = await pipelineFor(tx, member, pipelineId, { change: false });
  const ids = rows.filter((row) => row.pipelineId !== pipelineId).map((row) => row.id);

  if (ids.length === 0) return;

  const mapped = await tx
    .select({ id: tickets.id, statusId: firstStatusOf(pipelineId, current.type) })
    .from(tickets)
    .innerJoin(current, eq(current.id, tickets.statusId))
    .leftJoin(
      channelMembers,
      and(eq(channelMembers.channelId, target.channelId), eq(channelMembers.userId, member.userId)),
    )
    .where(and(inArray(tickets.id, ids), ticketVisible(member, pipelineId)))
    .orderBy(asc(tickets.createdAt), asc(tickets.id));

  if (mapped.length !== ids.length)
    throw new ORPCError('FORBIDDEN', { message: 'You cannot see every ticket in that pipeline' });

  if (mapped.some((row) => !row.statusId))
    throw new ORPCError('BAD_REQUEST', {
      message: `${target.name} has no status in the stage of every ticket`,
    });

  await assertDestinations(
    tx,
    member,
    mapped.flatMap((row) => row.statusId ?? []),
  );
  const numbers = await nextNumbers(tx, pipelineId, mapped.length);
  const order = mapped.map((row) => row.id);

  await tx
    .update(tickets)
    .set({
      channelId: target.channelId,
      pipelineId,
      statusId: byTicket(
        order,
        mapped.map((row) => row.statusId),
      ),
      number: byTicket(order, numbers),
      statusChangedAt: new Date(),
      statusChangedBy: member.userId,
    })
    .where(inArray(tickets.id, order));
};

/** The status every ticket moves to, which must be in their pipeline. */
const statusFor = async (tx: Tx, rows: TicketRow[], statusId: string) => {
  const [status] = await tx
    .select({ pipelineId: pipelineStatuses.pipelineId })
    .from(pipelineStatuses)
    .where(eq(pipelineStatuses.id, statusId));

  if (!status) throw new ORPCError('NOT_FOUND', { message: 'No such status' });

  if (rows.some((row) => row.pipelineId !== status.pipelineId))
    throw new ORPCError('BAD_REQUEST', { message: "Pick a status of the tickets' pipeline" });
};

/** Unless the ticket is already in `statusId`, `value`; otherwise the column as it is. */
const onMove = (
  statusId: string,
  column: typeof tickets.statusChangedAt | typeof tickets.statusChangedBy,
  value: unknown,
) => sql`case when ${tickets.statusId} = ${statusId} then ${column} else ${value} end`;

/**
 * Applies one change to tickets the caller may change (`ticketsFor`), in their transaction: the
 * fields, a status move, a pipeline move, the SLA they imply, then each ticket's timeline events.
 */
export const changeTickets = async (
  tx: Tx,
  member: PluginMember,
  held: { id: string }[],
  { statusId, pipelineId, properties, ...fields }: Change,
) => {
  const ids = held.map((row) => row.id);
  const rows = await snapshot(tx, ids);
  const edits = Object.keys(fields).length > 0 || properties !== undefined;

  const moves = rows.some(
    (row) =>
      (statusId !== undefined && row.statusId !== statusId) ||
      (pipelineId !== undefined && row.pipelineId !== pipelineId),
  );

  await assertRights(tx, member, ids, { edits, moves, statusId });
  await assertLinks(tx, fields);

  if (pipelineId) await moveToPipeline(tx, member, rows, pipelineId);

  if (statusId) await statusFor(tx, rows, statusId);

  const moved = statusId
    ? {
        statusId,
        statusChangedAt: onMove(statusId, tickets.statusChangedAt, sql`now()`),
        statusChangedBy: onMove(statusId, tickets.statusChangedBy, member.userId),
      }
    : {};

  if (edits || statusId)
    await tx
      .update(tickets)
      .set({
        ...fields,
        ...moved,
        ...(properties ? { propertiesData: properties } : {}),
      })
      .where(inArray(tickets.id, ids));

  if (statusId || pipelineId || fields.priority !== undefined || fields.state === 'active')
    await refreshSla(tx, inArray(tickets.id, ids), rows, pipelineId);

  const after = await snapshot(tx, ids);

  // Checked after the write, so a change of one date is held against the other one as stored.
  const plans = fields.startDate !== undefined || fields.targetDate !== undefined;

  if (plans && !after.every(datesInOrder))
    throw new ORPCError('BAD_REQUEST', { message: DATES_OUT_OF_ORDER });

  await ticketsFor(tx, member, ids);
  await publish(tx, member, changeEvents(rows, after));
  // The customers before and after, so a ticket handed to someone else leaves one tab and joins
  // the other.
  const { customerId } = fields;

  await signalTickets(tx, member, [
    ...rows,
    ...(customerId ? rows.map(({ id }) => ({ id, customerId })) : []),
  ]);
};

const TicketUpdate = Changes.omit({ pipelineId: true }).extend({ id: z.string() });

/**
 * Changes what is given on one ticket, or moves it to another status of its pipeline. Its
 * custom fields change through `tickets.properties.save`, or an import, once core checks them.
 */
export const updateTicket = async (
  tx: Tx,
  member: PluginMember,
  { id, ...change }: z.infer<typeof TicketUpdate> & Pick<Change, 'properties'>,
) => {
  await changeTickets(tx, member, await ticketsFor(tx, member, [id]), change);

  return seenTicket(tx, member, id);
};

const update = writes(PERMISSIONS.channelView)
  .route({
    summary:
      'Change fields of a ticket or move it to another status; notifies new assignees and followers',
  })
  .input(TicketUpdate)
  .output(Ticket)
  .handler(({ input, context: { tx, member } }) => updateTicket(tx, member, input));

/** Assigns, prioritises, moves or archives the selected tickets: all of them, or none. */
const bulkUpdate = writes(PERMISSIONS.channelView)
  .route({
    summary:
      'Assign, prioritise, archive or move several tickets at once, all or none; notifies assignees and followers',
  })
  .input(
    Changes.pick({
      assigneeId: true,
      priority: true,
      statusId: true,
      pipelineId: true,
      state: true,
      branchId: true,
      departmentId: true,
    })
      .extend({ ids: Ids })
      .refine(({ ids, ...change }) => Object.keys(change).length > 0, 'Pick a change')
      .refine(
        ({ statusId, pipelineId }) => !(statusId && pipelineId),
        'Move the tickets to a pipeline or a status, not both',
      ),
  )
  .output(z.array(Ticket))
  .handler(async ({ input: { ids, ...change }, context: { tx, member } }) => {
    await changeTickets(tx, member, await ticketsFor(tx, member, ids), change);

    return ticketsById(tx, member, ids);
  });

/** Deletes the selected tickets, all of them or none; their channels' admins may. */
const bulkRemove = writes(PERMISSIONS.channelView)
  .route({ summary: 'Delete several tickets at once, all or none; only their channel admins may' })
  .input(z.object({ ids: Ids }))
  .output(z.object({ ids: z.array(z.string()) }))
  .handler(async ({ input, context: { tx, member } }) => {
    await ticketsFor(tx, member, input.ids, { remove: true });

    const removed = await tx
      .delete(tickets)
      .where(inArray(tickets.id, input.ids))
      .returning({ id: tickets.id, name: tickets.name, customerId: tickets.customerId });

    await auditRemoved(tx, member, removed);
    await signalTickets(tx, member, removed);

    return { ids: input.ids };
  });

const changeTags = writes(PERMISSIONS.channelView)
  .route({ summary: 'Add or remove one tag on the selected tickets' })
  .input(TagChange)
  .output(z.array(Ticket))
  .handler(async ({ input: { ids, tagId, action }, context: { tx, member } }) => {
    await ticketsFor(tx, member, ids);
    await assertRights(tx, member, ids, { edits: true, moves: false });
    await assertTags(tx, 'ticket', [tagId]);
    const before = await snapshot(tx, ids);
    const add = action === 'add';
    const changed = before.filter((row) => row.tagIds.includes(tagId) !== add);

    if (add && changed.some((row) => row.tagIds.length >= 100))
      throw new ORPCError('BAD_REQUEST', { message: 'A ticket can have at most 100 tags' });

    if (changed.length) {
      const affected = changed.map((row) => row.id);
      await tx
        .update(tickets)
        .set({
          tagIds: add
            ? sql`array_append(${tickets.tagIds},${tagId})`
            : sql`array_remove(${tickets.tagIds},${tagId})`,
        })
        .where(inArray(tickets.id, affected));
      await publish(tx, member, changeEvents(before, await snapshot(tx, affected)));
      await signalTickets(tx, member, changed);
    }

    return ticketsById(tx, member, ids);
  });

export const changeProcedures = { update, bulkUpdate, bulkRemove, changeTags };

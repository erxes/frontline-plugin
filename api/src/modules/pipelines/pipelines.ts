import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, count, eq, getTableColumns, ilike, inArray, or, type SQL } from 'drizzle-orm';
import { createInsertSchema, createSelectSchema, createUpdateSchema } from 'drizzle-zod';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import type { Tx } from '#/db/client.ts';
import { channelMembers } from '#/db/schema.ts';
import { pipelines, pipelineStatuses, SlaPolicy, STATUS_TYPES, tickets } from '#/db/tickets.ts';
import { reads, writes } from '#/orpc.ts';
import {
  canChangeSql,
  channelFor,
  heldInChannels,
  managesAll,
  membership,
} from '../channels/access.ts';
import { Blank, Title } from '../fields.ts';
import { compileFilter, type FilterFields } from '@erxes/plugin-sdk/filter';
import { FilterInput, likeText } from '../filter.ts';
import { firstPageCount, orderOf, PageInput, PageOutput } from '../paging.ts';
import { refreshSla } from '../tickets/sla.ts';
import { choices } from './choices.ts';
import { assertMailbox } from './mailbox.ts';
import { pipelineSeen } from './rights.ts';

/** Core user ids a setting lists. */
export const UserIds = z.array(z.string()).max(1000);

/** The ids of the ticket fields a setting lists. */
const FieldIds = z.array(z.string().max(100)).max(500);

const { orgId, ...pipelineColumns } = getTableColumns(pipelines);

/** What a pipeline's fields accept, the SLA checked as its column stores it. */
const refine = {
  name: () => Title,
  description: () => Blank(1000),
  numberConfig: () => Blank(100),
  numberSize: (schema: z.ZodNumber) => schema.min(1).max(8),
  nameConfig: () => Blank(200),
  slaPolicy: () => SlaPolicy,
  excludeCheckUserIds: () => UserIds,
  memberIds: () => UserIds,
  publicFieldIds: () => FieldIds,
};

/** The row, and whether the caller may change it, which the query selects. */
const Pipeline = createSelectSchema(pipelines, { slaPolicy: () => SlaPolicy })
  .omit({ orgId: true })
  .extend({
    /** Whether the caller may edit, move and delete it: its channel's admins may. */
    canManage: z.boolean(),
  });

/** CONFLICT when a ticket matches `used`: deleting what it points to would orphan it. */
export const refuseUsed = async (tx: Tx, used: SQL, message: string) => {
  const [ticket] = await tx.select({ id: tickets.id }).from(tickets).where(used).limit(1);

  if (ticket)
    throw new ORPCError('CONFLICT', { message: `${message}. Move or delete them first.` });
};

/** What a new pipeline starts with: one status per stage. */
const DEFAULT_STATUSES = [
  { type: STATUS_TYPES.new, name: 'New', color: '#3B82F6' },
  { type: STATUS_TYPES.open, name: 'Open', color: '#F59E0B' },
  { type: STATUS_TYPES.inProgress, name: 'In progress', color: '#FBBF24' },
  { type: STATUS_TYPES.resolved, name: 'Resolved', color: '#10B981' },
  { type: STATUS_TYPES.closed, name: 'Closed', color: '#6B7280' },
  { type: STATUS_TYPES.cancelled, name: 'Cancelled', color: '#EF4444' },
];

/**
 * The pipeline `member` may act on: its channel's members read it, unless it is private and
 * leaves them out; the channel's admins and members who manage every channel change it.
 */
export const pipelineFor = async (
  tx: Tx,
  member: PluginMember,
  id: string,
  { change }: { change: boolean },
) => {
  const [pipeline] = await tx.select(pipelineColumns).from(pipelines).where(eq(pipelines.id, id));

  if (!pipeline) throw new ORPCError('NOT_FOUND', { message: 'No such pipeline' });

  const { role } = await channelFor(tx, member, pipeline.channelId, { change });

  if (
    pipeline.visibility === 'private' &&
    role !== 'admin' &&
    !managesAll(member) &&
    !pipeline.memberIds.includes(member.userId)
  )
    throw new ORPCError('NOT_FOUND', { message: 'No such pipeline' });

  return pipeline;
};

/** Pipelines with whether the caller may change each. Callers check the channel first. */
const pipelineRows = (tx: Tx, member: PluginMember) =>
  tx
    .select({ ...pipelineColumns, canManage: canChangeSql(member) })
    .from(pipelines)
    .leftJoin(channelMembers, membership(member, pipelines.channelId))
    .$dynamic();

const pipelineById = async (tx: Tx, member: PluginMember, id: string) => {
  const [row] = await pipelineRows(tx, member).where(eq(pipelines.id, id));

  if (!row) throw new ORPCError('NOT_FOUND', { message: 'No such pipeline' });

  return row;
};

/** What the list's filter bar narrows pipelines by (`ui/src/modules/pipelines/PipelinesPage.tsx`). */
const PIPELINE_FILTER: FilterFields = {
  'subject.name': { type: 'text', expr: pipelines.name },
  'subject.description': { type: 'text', expr: pipelines.description },
  'subject.createdBy': { type: 'member', expr: pipelines.createdBy },
  'subject.createdAt': { type: 'date', expr: pipelines.createdAt },
  'subject.updatedAt': { type: 'date', expr: pipelines.updatedAt },
};

const order = orderOf(pipelines);

/**
 * A channel's pipelines the caller sees (`pipelineSeen`), newest first, `limit` at a time,
 * narrowed by the filter bar, and how many match: `search` matches the name or description, ignoring case.
 */
const list = reads(PERMISSIONS.channelView)
  .route({ summary: "List a channel's pipelines you see, newest first, filtered and paged" })
  .input(z.object({ channelId: z.string(), ...PageInput, ...FilterInput }))
  .output(
    z.object({
      pipelines: z.array(Pipeline),
      ...PageOutput,
    }),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    await channelFor(tx, member, input.channelId, { change: false });

    const matches = and(
      eq(pipelines.channelId, input.channelId),
      pipelineSeen(member),
      input.search
        ? or(
            ilike(pipelines.name, likeText(input.search)),
            ilike(pipelines.description, likeText(input.search)),
          )
        : undefined,
      compileFilter(PIPELINE_FILTER, input.filter, { me: member.userId }),
    );

    const rows = await pipelineRows(tx, member)
      .where(and(matches, order.after(input.cursor)))
      .orderBy(...order.orderBy)
      .limit(input.limit + 1);

    const { items, nextCursor } = await order.page(tx, rows, input.limit);

    return {
      pipelines: items,
      nextCursor,
      totalCount: await firstPageCount(input.cursor, () =>
        tx
          .select({ value: count() })
          .from(pipelines)
          .leftJoin(channelMembers, membership(member, pipelines.channelId))
          .where(matches),
      ),
    };
  });

/** One pipeline. */
const get = reads(PERMISSIONS.channelView)
  .route({ summary: 'Get one pipeline by id, with its settings' })
  .input(z.object({ id: z.string() }))
  .output(Pipeline)
  .handler(async ({ input, context: { tx, member } }) => {
    await pipelineFor(tx, member, input.id, { change: false });

    return pipelineById(tx, member, input.id);
  });

/** A new pipeline in a channel the caller is an admin of, with one status per stage. */
const create = writes(PERMISSIONS.channelView)
  .route({
    summary: 'Create a pipeline in a channel you admin, with one default status per stage',
  })
  .input(
    createInsertSchema(pipelines, refine)
      .pick({ channelId: true, name: true, description: true })
      .partial({ description: true }),
  )
  .output(Pipeline)
  .handler(async ({ input, context: { tx, member } }) => {
    await channelFor(tx, member, input.channelId, { change: true });

    const [created] = await tx
      .insert(pipelines)
      .values({ ...input, orgId: member.orgId, createdBy: member.userId })
      .returning({ id: pipelines.id });

    if (!created) throw new ORPCError('INTERNAL_SERVER_ERROR');

    await tx.insert(pipelineStatuses).values(
      DEFAULT_STATUSES.map((status) => ({
        ...status,
        orgId: member.orgId,
        pipelineId: created.id,
        order: 0,
      })),
    );

    return pipelineById(tx, member, created.id);
  });

/** Changes what is given, or moves the pipeline to another channel the caller is an admin of. */
const update = writes(PERMISSIONS.channelView)
  .route({
    summary:
      "Change a pipeline's settings, such as numbering, SLA and visibility, or move it to a channel you admin",
  })
  .input(
    createUpdateSchema(pipelines, refine)
      .pick({
        channelId: true,
        name: true,
        description: true,
        numberConfig: true,
        numberSize: true,
        nameConfig: true,
        slaPolicy: true,
        isCheckUser: true,
        isCheckDepartment: true,
        isCheckBranch: true,
        isCheckDate: true,
        excludeCheckUserIds: true,
        visibility: true,
        memberIds: true,
        publicTickets: true,
        publicFieldIds: true,
        approvePublic: true,
        customerComments: true,
        mailIntegrationId: true,
        mailStatusId: true,
      })
      .extend({ id: z.string() }),
  )
  .output(Pipeline)
  .handler(async ({ input: { id, ...fields }, context: { tx, member } }) => {
    const pipeline = await pipelineFor(tx, member, id, { change: true });

    const channelId = fields.channelId ?? pipeline.channelId;
    const moves = channelId !== pipeline.channelId;

    if (moves) await channelFor(tx, member, channelId, { change: true });

    await assertMailbox(tx, { id, channelId }, fields);

    // Going private turns its public tickets off for good, so opening it again shows nobody outside.
    const isPrivate = (fields.visibility ?? pipeline.visibility) === 'private';

    await tx
      .update(pipelines)
      .set({
        // Its mailbox is the old channel's, so a move leaves it behind.
        ...(moves && { mailIntegrationId: null }),
        ...fields,
        ...(isPrivate && { publicTickets: false }),
      })
      .where(eq(pipelines.id, id));

    if (fields.slaPolicy !== undefined) await refreshSla(tx, eq(tickets.pipelineId, id));

    return pipelineById(tx, member, id);
  });

/**
 * Deletes pipelines and their statuses: all of them, or none when the caller may not delete one.
 * CONFLICT while one has tickets.
 */
const remove = writes(PERMISSIONS.channelView)
  .route({
    summary: 'Delete pipelines and their statuses, all or none; refused while one has tickets',
  })
  .input(z.object({ ids: z.array(z.string()).min(1).max(500) }))
  .output(z.object({ ids: z.array(z.string()) }))
  .handler(async ({ input, context: { tx, member } }) => {
    await heldInChannels(
      tx,
      member,
      input.ids,
      await tx
        .select({ channelId: pipelines.channelId })
        .from(pipelines)
        .where(inArray(pipelines.id, input.ids)),
      { change: true, noun: 'pipeline' },
    );
    await refuseUsed(
      tx,
      inArray(tickets.pipelineId, input.ids),
      'A pipeline you picked has tickets',
    );

    const removed = await tx
      .delete(pipelines)
      .where(inArray(pipelines.id, input.ids))
      .returning({ id: pipelines.id });

    return { ids: removed.map((row) => row.id) };
  });

export const pipelineProcedures = { list, get, create, update, remove, choices };

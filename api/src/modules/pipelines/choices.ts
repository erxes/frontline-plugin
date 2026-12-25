import { and, asc, eq, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { channelMembers } from '#/db/schema.ts';
import { pipelines, pipelineStatuses, tickets } from '#/db/tickets.ts';
import { reads } from '#/orpc.ts';
import { membership, seenBy } from '../channels/access.ts';
import { pipelineSeen, statusRights } from './rights.ts';

const Choice = createSelectSchema(pipelines).pick({
  id: true,
  channelId: true,
  name: true,
  publicTickets: true,
});

const StatusChoice = createSelectSchema(pipelineStatuses)
  .pick({ id: true, pipelineId: true, name: true, color: true, type: true })
  .extend({
    /** Whether the caller may edit, and move, tickets in it (`rights.ts`). */
    canEdit: z.boolean(),
    canMove: z.boolean(),
  });

/** When a pipeline's tickets last changed, null for a pipeline with none. */
const lastTicketAt = sql`(select max(${tickets.updatedAt}) from ${tickets} where ${tickets.pipelineId} = ${pipelines.id})`;

/**
 * Every pipeline the caller sees in the channels they see, the one whose tickets changed last
 * first, then by name, so the busiest lead the sidebar and the tickets page opens on one; and the
 * statuses they see by stage and order, with what they may do in each: what a ticket is filed
 * under, for the ticket screens' pickers and filters.
 */
export const choices = reads(PERMISSIONS.channelView)
  .route({
    summary:
      'List every pipeline and status you see, with whether you may edit or move tickets in each status',
  })
  .output(z.object({ pipelines: z.array(Choice), statuses: z.array(StatusChoice) }))
  .handler(async ({ context: { tx, member } }) => {
    const seen = seenBy(member, pipelines.channelId);
    const rights = statusRights(member);

    const pipelineList = await tx
      .select({
        id: pipelines.id,
        channelId: pipelines.channelId,
        name: pipelines.name,
        publicTickets: pipelines.publicTickets,
      })
      .from(pipelines)
      .leftJoin(channelMembers, membership(member, pipelines.channelId))
      .where(and(seen, pipelineSeen(member)))
      .orderBy(sql`${lastTicketAt} desc nulls last`, asc(pipelines.name), asc(pipelines.id));

    const statuses = await tx
      .select({
        id: pipelineStatuses.id,
        pipelineId: pipelineStatuses.pipelineId,
        name: pipelineStatuses.name,
        color: pipelineStatuses.color,
        type: pipelineStatuses.type,
        canEdit: rights.canEdit,
        canMove: rights.canMove,
      })
      .from(pipelineStatuses)
      .innerJoin(pipelines, eq(pipelines.id, pipelineStatuses.pipelineId))
      .leftJoin(channelMembers, membership(member, pipelines.channelId))
      .where(and(seen, rights.canSee))
      .orderBy(
        asc(pipelineStatuses.type),
        asc(pipelineStatuses.order),
        asc(pipelineStatuses.createdAt),
      );

    return { pipelines: pipelineList, statuses };
  });

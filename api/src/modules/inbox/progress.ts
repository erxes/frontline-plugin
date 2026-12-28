import { and, asc, count, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { conversations, conversationTags, integrations } from '#/db/inbox.ts';
import { tags } from '#/db/tags.ts';
import { reads } from '#/orpc.ts';
import { Count, countWhere, dayOf, TagCount, TimeZone, within } from '../reports/shared.ts';
import { conversationKind } from './kinds.ts';
import { INBOX_SCOPE, visibleIntegrations } from './shownIn.ts';

/** How many conversations are in each status now. */
const StatusCounts = z.object({ new: Count, open: Count, resolved: Count });

const byStatus = {
  new: countWhere(eq(conversations.status, 'new')),
  open: countWhere(eq(conversations.status, 'open')),
  resolved: countWhere(eq(conversations.status, 'resolved')),
};

/**
 * One customer's conversations by status: by the day they started, assignee, source and tag. It
 * counts the channels the inbox lists for the caller, so it agrees with the customer's
 * conversations listed under it.
 */
const progress = reads(PERMISSIONS.inboxView)
  .route({
    summary:
      'Count a customer’s conversations in your channels by status, per day started in an IANA timeZone, assignee, source and tag; from/to (ISO date-times) are optional',
  })
  .input(
    z
      .object({
        customerId: z.string().min(1),
        timeZone: TimeZone,
        from: z.date().optional(),
        to: z.date().optional(),
      })
      .refine(({ from, to }) => !from || !to || from < to, 'The period ends before it starts'),
  )
  .output(
    z.object({
      /** Only the days a conversation started on, oldest first. */
      days: z.array(StatusCounts.extend({ day: z.string() })),
      /** `assigneeId` is null for the conversations nobody has. */
      assignees: z.array(StatusCounts.extend({ assigneeId: z.string().nullable() })),
      sources: z.array(StatusCounts.extend({ kind: z.string() })),
      /** A conversation with two tags counts under both; one without counts under none. */
      tags: z.array(TagCount.omit({ count: true }).extend(StatusCounts.shape)),
    }),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    const visible = visibleIntegrations(member, INBOX_SCOPE);

    const theirs = and(
      eq(conversations.customerId, input.customerId),
      within(conversations.createdAt, input),
    );

    const days = await tx
      .select({ day: dayOf(conversations.createdAt, input), ...byStatus })
      .from(conversations)
      .innerJoin(visible, eq(integrations.id, conversations.integrationId))
      .where(theirs)
      .groupBy(sql`1`)
      .orderBy(sql`1`);

    const assignees = await tx
      .select({ assigneeId: conversations.assigneeId, ...byStatus })
      .from(conversations)
      .innerJoin(visible, eq(integrations.id, conversations.integrationId))
      .where(theirs)
      .groupBy(conversations.assigneeId)
      .orderBy(desc(count()), asc(conversations.assigneeId));

    const sources = await tx
      .select({ kind: conversationKind, ...byStatus })
      .from(conversations)
      .innerJoin(visible, eq(integrations.id, conversations.integrationId))
      .where(theirs)
      .groupBy(sql`1`)
      .orderBy(desc(count()), sql`1`);

    const tagged = await tx
      .select({ tagId: tags.id, name: tags.name, colorCode: tags.colorCode, ...byStatus })
      .from(conversations)
      .innerJoin(visible, eq(integrations.id, conversations.integrationId))
      .innerJoin(conversationTags, eq(conversationTags.conversationId, conversations.id))
      .innerJoin(tags, eq(tags.id, conversationTags.tagId))
      .where(theirs)
      .groupBy(tags.id)
      .orderBy(desc(count()), asc(tags.name));

    return { days, assignees, sources, tags: tagged };
  });

export const progressProcedures = { progress };

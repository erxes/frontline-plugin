import { createHash } from 'node:crypto';
import type { CoreCall, PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { messages } from '#/db/inbox.ts';
import { channelMembers, channels } from '#/db/schema.ts';
import { tags } from '#/db/tags.ts';
import { pipelines, pipelineStatuses, Priority, tickets } from '#/db/tickets.ts';
import { askedMember, membership, seenBy } from '../channels/access.ts';
import { pipelineFor } from '../pipelines/pipelines.ts';
import { pipelineSeen, statusRights } from '../pipelines/rights.ts';
import { ticketsSeenBy } from './shared.ts';
import { fileTicket } from './tickets.ts';

const Input = z.object({
  pipelineId: z.string().min(1),
  statusId: z.string().optional(),
  name: z.string().trim().min(1).max(500),
  description: z.string().trim().max(10_000).optional(),
  priority: z.coerce.number().pipe(Priority).optional(),
  assigneeIds: z.array(z.string()).max(100).default([]),
  startDate: z.coerce.date().optional(),
  targetDate: z.coerce.date().optional(),
  tagIds: z.array(z.string()).max(100).optional(),
  attachFiles: z.boolean().default(false),
});

/** The step's input; a field the builder cleared arrives as an empty string and counts as unset. */
const Filled = z
  .record(z.string(), z.unknown())
  .transform((input) =>
    Object.fromEntries(Object.entries(input).filter(([, value]) => value !== '')),
  )
  .pipe(Input);

const Call = z.object({
  input: Filled,
  context: z.object({
    event: z
      .object({
        subjectType: z.string().nullish(),
        subjectId: z.string().nullish(),
        payload: z
          .object({ conversationId: z.string(), customerId: z.string(), messageId: z.string() })
          .partial()
          .nullish(),
      })
      .nullish(),
    subject: z.object({ type: z.string().nullish(), id: z.string() }).nullish(),
  }),
});

/** The id of the run's record when it is a `type`: its subject, else what its event is about. */
const aboutOf = (
  { subject, event }: z.output<typeof Call>['context'],
  type: 'customer' | 'company',
) =>
  (subject && (subject.type ?? 'customer') === type ? subject.id : null) ??
  (event?.subjectType === type ? event.subjectId : null) ??
  null;

/** The files of the customer's message the run started on. */
const filesOf = async (tx: Tx, message: { conversationId?: string; messageId?: string }) => {
  if (!message.conversationId || !message.messageId) return [];

  const [found] = await tx
    .select({ attachments: messages.attachments })
    .from(messages)
    .where(
      and(
        eq(messages.id, message.messageId),
        eq(messages.conversationId, message.conversationId),
        eq(messages.internal, false),
      ),
    );

  return found?.attachments ?? [];
};

/**
 * Files a ticket for the run's customer and the conversation it started on, once per step. The
 * first of `assigneeIds` is its assignee and the rest work it too.
 */
export const createTicket = async (call: CoreCall, body: unknown, key: string) => {
  const { input, context } = Call.parse(body);
  const event = context.event;
  const id = createHash('sha256').update(`${call.orgId}:${key}`).digest('base64url');

  const customerId = aboutOf(context, 'customer') ?? event?.payload?.customerId ?? null;

  const member = askedMember(call.orgId, call.userId);

  return withOrg(call.orgId, async (tx) => {
    // Two deliveries of one step must agree before either takes a ticket number.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id}, 0))`);

    const [existing] = await tx
      .select({
        id: tickets.id,
        // A retry still succeeds after a move, without disclosing a hidden destination's number.
        number: sql<string | null>`case when ${ticketsSeenBy(member)} then ${tickets.number} end`,
      })
      .from(tickets)
      .leftJoin(channelMembers, membership(member, tickets.channelId))
      .where(eq(tickets.id, id));

    if (existing) return { ticketId: existing.id, number: existing.number };

    const pipeline = await pipelineFor(tx, member, input.pipelineId, { change: false });

    const { attachFiles, assigneeIds, pipelineId: _, ...fields } = input;
    const [assigneeId, ...assignedMemberIds] = assigneeIds;

    const ticketId = await fileTicket(tx, member, pipeline, {
      ...fields,
      id,
      assigneeId,
      assignedMemberIds,
      attachments: attachFiles ? await filesOf(tx, event?.payload ?? {}) : [],
      customerId,
      companyId: aboutOf(context, 'company'),
      conversationId: event?.payload?.conversationId ?? null,
    });

    const [filed] = await tx
      .select({ number: tickets.number })
      .from(tickets)
      .where(eq(tickets.id, ticketId));

    return { ticketId, number: filed?.number ?? null };
  });
};

const assertViewer = (member: PluginMember) => {
  if (!member.can(PERMISSIONS.channelView))
    throw new ORPCError('FORBIDDEN', {
      message: `You need the ${PERMISSIONS.channelView} permission`,
    });
};

export const pipelineChoices = async (member: PluginMember) => {
  assertViewer(member);

  const rows = await withOrg(member.orgId, (tx) =>
    tx
      .select({ value: pipelines.id, pipeline: pipelines.name, channel: channels.name })
      .from(pipelines)
      .innerJoin(channels, eq(channels.id, pipelines.channelId))
      .leftJoin(channelMembers, membership(member, pipelines.channelId))
      .where(and(seenBy(member, pipelines.channelId), pipelineSeen(member)))
      .orderBy(asc(channels.name), asc(pipelines.name)),
  );

  return rows.map(({ value, pipeline, channel }) => ({ value, label: `${channel} · ${pipeline}` }));
};

/**
 * The statuses `member` may put a ticket in, in board order: those of `pipelineId`, or every
 * pipeline's, each named with its pipeline, for a condition.
 */
export const statusChoices = async (member: PluginMember, pipelineId?: string) => {
  assertViewer(member);

  const rights = statusRights(member);

  const rows = await withOrg(member.orgId, (tx) =>
    tx
      .select({
        value: pipelineStatuses.id,
        status: pipelineStatuses.name,
        pipeline: pipelines.name,
      })
      .from(pipelineStatuses)
      .innerJoin(pipelines, eq(pipelines.id, pipelineStatuses.pipelineId))
      .leftJoin(channelMembers, membership(member, pipelines.channelId))
      .where(
        and(
          seenBy(member, pipelines.channelId),
          rights.canSee,
          rights.canMove,
          pipelineId ? eq(pipelines.id, pipelineId) : undefined,
        ),
      )
      .orderBy(
        asc(pipelines.name),
        asc(pipelines.id),
        asc(pipelineStatuses.type),
        asc(pipelineStatuses.order),
      ),
  );

  return rows.map(({ value, status, pipeline }) => ({
    value,
    label: pipelineId ? status : `${pipeline} · ${status}`,
  }));
};

export const ticketTagChoices = async (member: PluginMember) => {
  assertViewer(member);

  return withOrg(member.orgId, (tx) =>
    tx
      .select({ value: tags.id, label: tags.name })
      .from(tags)
      .where(eq(tags.type, 'ticket'))
      .orderBy(asc(tags.name)),
  );
};

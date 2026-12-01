import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { eq, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { CHANNEL_TIMELINE, core, FORM_TIMELINE, PERMISSIONS, TICKET_TIMELINE } from '#/core.ts';
import { PLUGIN } from '#/config.ts';
import { withOrg } from '#/db/client.ts';
import { inOrder } from '#/modules/integrations/provider.ts';
import { forms } from '#/db/forms.ts';
import { helpCenters } from '#/db/helpcenter.ts';
import { channels, kbCategories, kbTopics, responseTemplates } from '#/db/schema.ts';
import { tags } from '#/db/tags.ts';
import { pipelines, tickets } from '#/db/tickets.ts';
import { writesWithCore } from '#/orpc.ts';

type Kind = {
  table: PgTable & { id: PgColumn; createdBy: PgColumn; createdAt: PgColumn };
  label: PgColumn;
  /** The record's timeline in core, for the kinds that have one. */
  timeline?: { type: string; link: (id: string) => string };
  /** A ticket's line goes on its customer's timeline too. */
  customer?: PgColumn;
  /** Tickets keep null for "not made by a member"; the rest keep an empty id. */
  nullable?: boolean;
};

const KINDS = {
  channel: {
    table: channels,
    label: channels.name,
    timeline: {
      type: CHANNEL_TIMELINE,
      link: (id) => `/${PLUGIN}/settings/channels/${encodeURIComponent(id)}`,
    },
  },
  form: {
    table: forms,
    label: forms.name,
    timeline: { type: FORM_TIMELINE, link: (id) => `/${PLUGIN}/forms/${encodeURIComponent(id)}` },
  },
  ticket: {
    table: tickets,
    label: tickets.name,
    timeline: {
      type: TICKET_TIMELINE,
      link: (id) => `/${PLUGIN}/tickets/${encodeURIComponent(id)}`,
    },
    customer: tickets.customerId,
    nullable: true,
  },
  pipeline: { table: pipelines, label: pipelines.name },
  tag: { table: tags, label: tags.name },
  responseTemplate: { table: responseTemplates, label: responseTemplates.name },
  kbTopic: { table: kbTopics, label: kbTopics.title },
  kbCategory: { table: kbCategories, label: kbCategories.title },
  helpCenter: { table: helpCenters, label: helpCenters.title },
} satisfies Record<z.infer<typeof Origin>['kind'], Kind>;

const HistoryEntry = z.object({
  /** The old system's id for the line, so a rerun adds it once. */
  key: z.string().regex(/^[\w.:-]{1,80}$/),
  /** `fields_changed`, `moved`, … : the record's own event type without its prefix. */
  type: z.string().regex(/^[a-z_]{1,40}$/),
  summary: z.string().trim().min(1).max(500),
  occurredAt: z.coerce.date(),
  userId: z.string().min(1).nullable().default(null),
});

const Origin = z.object({
  kind: z.enum([
    'channel',
    'form',
    'ticket',
    'pipeline',
    'tag',
    'responseTemplate',
    'kbTopic',
    'kbCategory',
    'helpCenter',
  ]),
  id: z.string().min(1),
  createdAt: z.coerce.date(),
  /** The member who made it in the old system, as a core user id; null when they aren't here. */
  createdBy: z.string().min(1).nullable(),
  /** Older lines of its timeline, for a kind that has one. */
  history: z
    .array(HistoryEntry)
    .max(20)
    .default([])
    .refine((lines) => new Set(lines.map((line) => line.key)).size === lines.length, {
      message: 'Each history line needs its own key',
    }),
});

const Input = z.object({ records: z.array(Origin).min(1).max(20) });

type Origin = z.infer<typeof Origin>;

/**
 * How long after the row's creation the loader's own lines can be: they share its transaction,
 * so a minute is plenty, and a line a member added later is never in it.
 */
const LOAD_WINDOW_MS = 60_000;

/**
 * A timeline line this procedure made, so a rerun adds nothing: `created` for the record's own
 * line, `history:<key>` for an older one, so the two never collide.
 */
const originKey = (id: string, key: string) => `origin:${id}:${key}`;

type Activities = ReturnType<(typeof core)['forOrg']>['activities'];

/** Puts the record's creation and older lines on its timeline, and its customer's, at their times. */
const addOldLines = async (
  client: Activities,
  origin: Origin,
  record: { label: string; customerId: string | null },
  timeline: NonNullable<Kind['timeline']>,
) => {
  const targetType = timeline.type;

  const lines = [
    {
      key: 'created',
      type: 'created',
      summary: `Created ${record.label}`,
      occurredAt: origin.createdAt,
      userId: origin.createdBy,
    },
    ...origin.history.map((line) => ({ ...line, key: `history:${line.key}` })),
  ];

  // One line at a time: a full batch is a few hundred calls, too many to send to core at once.
  const made = await inOrder(lines, async (line) => {
    const entry = {
      type: `${targetType}.${line.type}`,
      summary: line.summary,
      data: { imported: true },
      link: timeline.link(origin.id),
      occurredAt: line.occurredAt.toISOString(),
      entityType: targetType,
      entityId: origin.id,
      ...(line.userId ? { actorUserId: line.userId } : {}),
    };

    const own = await client.create({
      ...entry,
      targetType,
      targetId: origin.id,
      dedupeKey: originKey(origin.id, line.key),
    });

    const theirs = record.customerId
      ? await client.create({
          ...entry,
          targetType: 'customer',
          targetId: record.customerId,
          dedupeKey: originKey(origin.id, `${line.key}:customer`),
        })
      : { created: false };

    return Number(own.created) + Number(theirs.created);
  });

  return made.reduce((sum, count) => sum + count, 0);
};

/**
 * Takes the loader's lines off the record's timeline (and their twins on the customer's), then
 * puts its old history there at the old times. Runs before the row changes: its current
 * `createdAt` is when the loader made it, which tells the loader's lines from later ones.
 */
const rewriteTimeline = async (member: PluginMember, origin: Origin) => {
  const kind: Kind = KINDS[origin.kind];

  const [row] = await withOrg(member.orgId, (tx) =>
    tx
      .select({
        label: kind.label,
        createdAt: kind.table.createdAt,
        customerId: kind.customer ?? sql<null>`null`,
      })
      .from(kind.table)
      .where(eq(kind.table.id, origin.id)),
  );

  if (!row) throw new ORPCError('NOT_FOUND', { message: `No ${origin.kind} ${origin.id}` });

  const record = z
    .object({ label: z.string(), createdAt: z.date(), customerId: z.string().nullable() })
    .parse(row);

  const { timeline } = kind;

  if (!timeline) return { removed: 0, added: 0 };

  const client = core.forOrg(member.orgId).activities;
  const targetType = timeline.type;
  const loadedAt = record.createdAt.getTime();

  // The loader's lines on a timeline: by the importing member, within a minute of the row.
  const loaderLines = async (
    target: { targetType: string; targetId: string },
    cursor?: string,
  ): Promise<Awaited<ReturnType<Activities['list']>>['data']> => {
    const { data, pageInfo } = await client.list({
      ...target,
      source: PLUGIN,
      actorId: member.userId,
      from: new Date(loadedAt - LOAD_WINDOW_MS).toISOString(),
      to: new Date(loadedAt + LOAD_WINDOW_MS).toISOString(),
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });

    const rest =
      pageInfo.hasNextPage && pageInfo.endCursor
        ? await loaderLines(target, pageInfo.endCursor)
        : [];

    return [...data, ...rest].filter(
      (entry) =>
        entry.entityType === targetType &&
        entry.entityId === origin.id &&
        entry.data.imported !== true,
    );
  };

  const loaders = [
    ...(await loaderLines({ targetType, targetId: origin.id })),
    // The same events reached the ticket's customer's timeline too.
    ...(record.customerId
      ? await loaderLines({ targetType: 'customer', targetId: record.customerId })
      : []),
  ];

  await inOrder(loaders, async (entry) => client.remove({ id: entry.id }));

  const added = await addOldLines(client, origin, record, timeline);

  return { removed: loaders.length, added };
};

const rewriteTimelines = async (member: PluginMember, input: z.infer<typeof Input>) => {
  const done = await inOrder(input.records, async (origin) => rewriteTimeline(member, origin));

  return {
    removed: done.reduce((sum, one) => sum + one.removed, 0),
    added: done.reduce((sum, one) => sum + one.added, 0),
  };
};

// Owner-only, like the conversation import: it rewrites who made a record and when.
const restamp = writesWithCore(PERMISSIONS.conversationImport, Input, rewriteTimelines)
  .route({
    summary:
      "Give records brought from an old system their old creator and creation time, and their timeline its old lines instead of the import's; a rerun changes nothing more",
  })
  .output(
    z.object({ updated: z.number().int(), removed: z.number().int(), added: z.number().int() }),
  )
  .handler(async ({ input, context: { tx, fromCore } }) => {
    await Promise.all(
      input.records.map(async (origin) => {
        const kind: Kind = KINDS[origin.kind];

        return tx
          .update(kind.table)
          .set({
            createdAt: origin.createdAt,
            createdBy: origin.createdBy ?? (kind.nullable ? null : ''),
          })
          .where(eq(kind.table.id, origin.id));
      }),
    );

    return { updated: input.records.length, ...fromCore };
  });

export const originProcedures = { restamp };

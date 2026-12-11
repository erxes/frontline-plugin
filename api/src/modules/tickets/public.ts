import { DataExtensionField, groupApplies } from '@erxes/core-contract';
import { and, count, eq } from 'drizzle-orm';
import { type Request, type Response, Router } from 'express';
import { z } from 'zod';
import { config } from '#/config.ts';
import { fileIdOf } from '#/coreFile.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { pipelines, pipelineStatuses, tickets } from '#/db/tickets.ts';
import { logger } from '#/logger.ts';
import { readsWithCore, writes } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { fail } from '../fail.ts';
import { carries, readFile, sendFile } from '../files.ts';
import { firstPageCount, orderOf } from '../paging.ts';
import { pipelineFor } from '../pipelines/pipelines.ts';
import { keyOfOrganization, organizationOfKey } from '../public.ts';
import { commentPage, publicCommentCount } from './commentRows.ts';
import { descriptionText } from './description.ts';
import { type TicketField, ticketFieldsOf } from './properties.ts';
import { publicFilter } from './publicFilter.ts';
import { valuesOf } from './shownFields.ts';

/** The address of pipeline `id`'s public tickets, under its organisation's `key`. */
const addressOf = ({ key, id }: { key: string; id: string }) =>
  `${config.publicUrl}/api/public/${encodeURIComponent(key)}/pipelines/${encodeURIComponent(id)}/tickets`;

/**
 * Where a website or app reads a pipeline's public tickets, under the organisation's key, made
 * the first time it is asked for.
 */
const publicAddress = writes(PERMISSIONS.channelView)
  .route({
    summary: "Get the address a website or app reads a pipeline's public tickets from",
  })
  .input(z.object({ id: z.string() }))
  .output(z.object({ url: z.string() }))
  .handler(async ({ input, context: { tx, member } }) => {
    const { id } = await pipelineFor(tx, member, input.id, { change: false });
    const key = await keyOfOrganization(tx, member.orgId);

    return { url: addressOf({ key, id }) };
  });

/** The field types whose value reads as it is kept; the others name members, files or records. */
const PUBLIC_TYPES: ReadonlySet<string> = new Set([
  'text',
  'longText',
  'number',
  'percent',
  'rating',
  'boolean',
  'date',
  'dateTime',
  'select',
  'multiSelect',
  'textList',
  'email',
  'phone',
  'url',
]);

/** The fields `pipelineId` may show publicly: the ones its tickets show to every role. */
const publishable = async (orgId: string, pipelineId: string) =>
  (await ticketFieldsOf(orgId)).filter(
    ({ type, settings, appliesTo }) =>
      PUBLIC_TYPES.has(type) &&
      !settings.hidden &&
      !settings.visibleTo?.length &&
      groupApplies(appliesTo, { pipeline: [pipelineId] }),
  );

/** The fields an admin picks from for the pipeline's public tickets (`publicFieldIds`). */
const publicFields = readsWithCore(
  PERMISSIONS.channelView,
  z.object({ id: z.string() }),
  (member, { id }) => publishable(member.orgId, id),
)
  .route({ summary: "List the ticket fields a pipeline's public tickets may show" })
  .output(z.array(DataExtensionField.pick({ id: true, label: true, type: true })))
  .handler(async ({ input, context: { tx, member, fromCore } }) => {
    await pipelineFor(tx, member, input.id, { change: false });

    return fromCore;
  });

export const publicTicketProcedures = { publicAddress, publicFields };

/** The pipeline `id`, if it shows its tickets to anyone. */
const isPublic = (id: string) =>
  and(eq(pipelines.id, id), eq(pipelines.publicTickets, true), eq(pipelines.visibility, 'public'));

/** The active tickets of pipeline `id`, outside its private statuses, but those held back. */
const shownIn = (id: string) =>
  and(
    eq(tickets.pipelineId, id),
    eq(tickets.state, 'active'),
    eq(tickets.isPublic, true),
    eq(pipelineStatuses.visibilityType, 'public'),
  );

/** The fields the pipeline picked, or none while core can't answer. */
export const pickedFields = async (
  orgId: string,
  pipeline: { id: string; publicFieldIds: string[] },
) => {
  if (pipeline.publicFieldIds.length === 0) return [];

  try {
    const fields = await publishable(orgId, pipeline.id);

    return fields.filter((field) => pipeline.publicFieldIds.includes(field.id));
  } catch (error) {
    logger.warn({ err: error, orgId }, 'ticket fields unavailable for public tickets');

    return [];
  }
};

/**
 * Tickets as anyone reads them, with `fields`. Nothing else of a ticket goes here: its
 * other fields can name the customer, and its other columns name members.
 */
const publicRows = (tx: Tx, fields: TicketField[]) =>
  tx
    .select({
      id: tickets.id,
      number: tickets.number,
      name: tickets.name,
      description: tickets.description,
      status: pipelineStatuses.name,
      statusType: pipelineStatuses.type,
      statusColor: pipelineStatuses.color,
      statusChangedAt: tickets.statusChangedAt,
      createdAt: tickets.createdAt,
      attachments: tickets.attachments,
      fields: valuesOf(fields),
      commentCount: publicCommentCount,
    })
    .from(tickets)
    .innerJoin(pipelineStatuses, eq(pipelineStatuses.id, tickets.statusId));

/**
 * The ticket as its public `address` shows it: its description as text, since a member's editor
 * keeps blocks, and its files where anyone opens them, since core's are for members only.
 */
const shownAt = (address: string, ticket: Awaited<ReturnType<typeof publicRows>>[number]) => ({
  ...ticket,
  description: descriptionText(ticket.description),
  attachments: ticket.attachments.map((file) => {
    const id = fileIdOf(file.url);

    return id ? { ...file, url: `${address}/${ticket.id}/files/${id}` } : file;
  }),
});

const Params = z.object({ key: z.string().max(100), id: z.string().max(100) });

const PageQuery = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const order = orderOf(tickets);

/** The public pipeline an address names, or undefined. */
const publicPipeline = async ({ key, id }: z.infer<typeof Params>) => {
  const orgId = await organizationOfKey(key);

  if (!orgId) return undefined;

  const [pipeline] = await withOrg(orgId, (tx) =>
    tx
      .select({
        id: pipelines.id,
        orgId: pipelines.orgId,
        publicFieldIds: pipelines.publicFieldIds,
      })
      .from(pipelines)
      .where(isPublic(id)),
  );

  return pipeline && { ...pipeline, address: addressOf({ key, id }) };
};

const CACHED = 'public, max-age=60';

/**
 * Answers what `read` finds in the public pipeline the address names, for a minute; 404 for a
 * key frontline never gave, a pipeline that isn't public, or nothing found.
 */
const answer =
  (
    read: (
      tx: Tx,
      pipeline: { id: string; address: string },
      fields: TicketField[],
      req: Request,
    ) => Promise<object | undefined>,
  ) =>
  async (req: Request, res: Response) => {
    try {
      const params = Params.safeParse(req.params);
      const opened = params.success ? await publicPipeline(params.data) : undefined;
      const fields = opened ? await pickedFields(opened.orgId, opened) : [];

      const found = opened && (await withOrg(opened.orgId, (tx) => read(tx, opened, fields, req)));

      if (!found) {
        res.status(404).json({ message: 'No such tickets' });

        return;
      }

      res.set('cache-control', CACHED).json(found);
    } catch (error) {
      fail(res, error, 'public tickets');
    }
  };

/** The pipeline's tickets `publicFilter` finds, newest first, `limit` at a time, and how many. */
const list = answer(async (tx, { id, address }, fields, req) => {
  const { cursor, limit } = PageQuery.parse(req.query);
  const shown = and(shownIn(id), publicFilter(req.query, fields));

  const rows = await publicRows(tx, fields)
    .where(and(shown, order.after(cursor)))
    .orderBy(...order.orderBy)
    .limit(limit + 1);

  const { items, nextCursor } = await order.page(tx, rows, limit);

  const totalCount = await firstPageCount(cursor, () =>
    tx
      .select({ value: count() })
      .from(tickets)
      .innerJoin(pipelineStatuses, eq(pipelineStatuses.id, tickets.statusId))
      .where(shown),
  );

  return { tickets: items.map((ticket) => shownAt(address, ticket)), nextCursor, totalCount };
});

/** One ticket of the pipeline. */
const get = answer(async (tx, { id, address }, fields, req) => {
  const ticketId = z.string().max(100).parse(req.params.ticketId);

  const [ticket] = await publicRows(tx, fields).where(and(shownIn(id), eq(tickets.id, ticketId)));

  return ticket && shownAt(address, ticket);
});

/** What anyone wrote on one ticket of the pipeline, oldest first, `limit` at a time. */
const comments = answer(async (tx, { id }, _fields, req) => {
  const ticketId = z.string().max(100).parse(req.params.ticketId);
  const page = PageQuery.parse(req.query);

  const [ticket] = await tx
    .select({ id: tickets.id })
    .from(tickets)
    .innerJoin(pipelineStatuses, eq(pipelineStatuses.id, tickets.statusId))
    .where(and(shownIn(id), eq(tickets.id, ticketId)));

  return ticket && commentPage(tx, ticketId, page, {});
});

const FileParams = Params.extend({
  ticketId: z.string().max(100),
  fileId: z.string().regex(/^[\w-]{1,64}$/),
});

/** The file on a public ticket the address names, from core, or null. */
const publicFile = async ({ ticketId, fileId, ...address }: z.infer<typeof FileParams>) => {
  const pipeline = await publicPipeline(address);

  if (!pipeline) return null;

  const [ticket] = await withOrg(pipeline.orgId, (tx) =>
    tx
      .select({ id: tickets.id })
      .from(tickets)
      .innerJoin(pipelineStatuses, eq(pipelineStatuses.id, tickets.statusId))
      .where(
        and(shownIn(pipeline.id), eq(tickets.id, ticketId), carries(tickets.attachments, fileId)),
      ),
  );

  return ticket ? readFile(pipeline.orgId, fileId) : null;
};

/** A photo or file of a public ticket, streamed from core, which serves its files to members only. */
const file = async (req: Request, res: Response) => {
  try {
    const params = FileParams.safeParse(req.params);
    const found = params.success ? await publicFile(params.data) : null;

    if (found) sendFile(res, found, CACHED);
    else res.status(404).json({ message: 'No such file' });
  } catch (error) {
    fail(res, error, 'public ticket file');
  }
};

/** The tickets anyone reads, at `/api/public/:key/pipelines/:id/tickets`. */
export const publicTicketsRouter = Router({ mergeParams: true })
  .get('/pipelines/:id/tickets', list)
  .get('/pipelines/:id/tickets/:ticketId', get)
  .get('/pipelines/:id/tickets/:ticketId/comments', comments)
  .get('/pipelines/:id/tickets/:ticketId/files/:fileId', file);

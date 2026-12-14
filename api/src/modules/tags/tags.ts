import { type ORPCErrorConstructorMap, ORPCError } from '@orpc/server';
import { and, asc, eq, getTableColumns, ilike, inArray, or, sql } from 'drizzle-orm';
import { createInsertSchema, createSelectSchema, createUpdateSchema } from 'drizzle-zod';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { type Tx, uniqueViolation } from '#/db/client.ts';
import { TAG_NAME_INDEX, TAG_TYPES, tags } from '#/db/tags.ts';
import { forms } from '#/db/forms.ts';
import { tickets } from '#/db/tickets.ts';
import { reads, writes } from '#/orpc.ts';
import { Color, Title, Ids } from '../fields.ts';
import { compileFilter, type FilterFields } from '@erxes/plugin-sdk/filter';
import { FilterInput, likeText } from '../filter.ts';
import { inOrder } from '../integrations/provider.ts';

const { orgId, ...tagColumns } = getTableColumns(tags);

const Tag = createSelectSchema(tags).omit({ orgId: true });

const refine = {
  groupName: () => z.string().trim().max(100),
  description: () => z.string().trim().max(1000),
  name: () => Title,
  colorCode: () => Color.nullable(),
};

const tagErrors = {
  TAG_NAME_TAKEN: {
    status: 409,
    message: 'Another tag has this name',
    data: z.object({ name: z.string() }),
  },
};

/** The one place Postgres's 23505 on the name index becomes TAG_NAME_TAKEN. */
const nameTaken =
  (errors: ORPCErrorConstructorMap<typeof tagErrors>, name: string | undefined) =>
  (error: unknown): never => {
    if (uniqueViolation(error) === TAG_NAME_INDEX)
      throw errors.TAG_NAME_TAKEN({ data: { name: name ?? '' } });

    throw error;
  };

const tagById = async (tx: Tx, id: string) => {
  const [row] = await tx.select(tagColumns).from(tags).where(eq(tags.id, id));

  if (!row) throw new ORPCError('NOT_FOUND', { message: 'No such tag' });

  return row;
};

export const TagChange = z.object({
  ids: Ids,
  tagId: z.string().min(1),
  action: z.enum(['add', 'remove']),
});

/** Refuses ids that aren't tags of `type`, so a record holds only real tags. */
export const assertTags = async (tx: Tx, type: (typeof TAG_TYPES)[number], ids: string[]) => {
  if (ids.length === 0) return;

  const found = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.type, type), inArray(tags.id, ids)));

  if (found.length !== new Set(ids).size)
    throw new ORPCError('BAD_REQUEST', { message: 'Pick tags of this list' });
};

const TAG_FILTER: FilterFields = {
  'subject.groupName': { type: 'select', expr: tags.groupName },
  'subject.description': { type: 'text', expr: tags.description },
  'subject.name': { type: 'text', expr: tags.name },
  'subject.type': { type: 'select', expr: tags.type },
  'subject.createdBy': { type: 'member', expr: tags.createdBy },
  'subject.createdAt': { type: 'date', expr: tags.createdAt },
};

/**
 * The tags of one type, or every type for the settings page, by name, narrowed by the filter
 * bar, as core's `tags.list` gives them so erxes-ui's tag pickers and filters take the query. A
 * member who reads channels, works the inbox or sees calls reads them, since each tags what they
 * see: a call's tags are its conversation's.
 */
const TAG_READERS = [PERMISSIONS.channelView, PERMISSIONS.inboxView, PERMISSIONS.callView];

const list = reads(TAG_READERS)
  .route({
    summary:
      'List tags of one type (ticket, conversation or form) or all, by name, searched and filtered',
  })
  .input(z.object({ type: z.enum(TAG_TYPES).optional(), ...FilterInput }))
  .output(z.object({ data: z.array(Tag) }))
  .handler(async ({ input, context: { tx, member } }) => ({
    data: await tx
      .select(tagColumns)
      .from(tags)
      .where(
        and(
          input.type ? eq(tags.type, input.type) : undefined,
          input.search
            ? or(
                ilike(tags.name, likeText(input.search)),
                ilike(tags.groupName, likeText(input.search)),
                ilike(tags.description, likeText(input.search)),
              )
            : undefined,
          compileFilter(TAG_FILTER, input.filter, { me: member.userId }),
        ),
      )
      .orderBy(asc(sql`lower(${tags.groupName})`), asc(sql`lower(${tags.name})`), tags.type),
  }));

const get = reads(TAG_READERS)
  .route({ summary: 'Get one tag by id' })
  .input(z.object({ id: z.string() }))
  .output(Tag)
  .handler(({ input, context: { tx } }) => tagById(tx, input.id));

const create = writes(PERMISSIONS.settingsManage)
  .route({ summary: 'Create a tag of a type with a name unique to it and an optional colour' })
  .errors(tagErrors)
  .input(
    createInsertSchema(tags, refine)
      .pick({ type: true, name: true, groupName: true, description: true, colorCode: true })
      .partial({ groupName: true, description: true, colorCode: true }),
  )
  .output(Tag)
  .handler(async ({ input, context: { tx, member }, errors }) => {
    const [row] = await tx
      .insert(tags)
      .values({ ...input, orgId: member.orgId, createdBy: member.userId })
      .returning(tagColumns)
      .catch(nameTaken(errors, input.name));

    if (!row) throw new ORPCError('INTERNAL_SERVER_ERROR');

    return row;
  });

const update = writes(PERMISSIONS.settingsManage)
  .route({ summary: "Edit a tag's name, group, description or colour" })
  .errors(tagErrors)
  .input(
    createUpdateSchema(tags, refine)
      .pick({ name: true, groupName: true, description: true, colorCode: true })
      .extend({ id: z.string() }),
  )
  .output(Tag)
  .handler(async ({ input: { id, ...fields }, context: { tx }, errors }) => {
    await tagById(tx, id);
    await tx.update(tags).set(fields).where(eq(tags.id, id)).catch(nameTaken(errors, fields.name));

    return tagById(tx, id);
  });

/** Deletes the tags and takes them off every ticket and form, in one transaction. */
const remove = writes(PERMISSIONS.settingsManage)
  .route({ summary: 'Delete tags and take them off every ticket and form' })
  .input(z.object({ ids: z.array(z.string()).min(1).max(500) }))
  .output(z.object({ ids: z.array(z.string()) }))
  .handler(async ({ input, context: { tx } }) => {
    const removed = await tx
      .delete(tags)
      .where(inArray(tags.id, input.ids))
      .returning({ id: tags.id });

    const ids = removed.map((row) => row.id);

    if (ids.length > 0)
      await inOrder([tickets, forms], (tagged) =>
        tx
          .update(tagged)
          .set({
            tagIds: sql`array(select unnest(${tagged.tagIds}) except select unnest(${sql.param(ids)}::text[]))`,
          })
          .where(sql`${tagged.tagIds} && ${sql.param(ids)}::text[]`),
      );

    return { ids };
  });

export const tagProcedures = { list, get, create, update, remove };

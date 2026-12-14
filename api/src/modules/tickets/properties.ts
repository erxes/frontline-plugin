import { isDeepStrictEqual } from 'node:util';
import type { ConditionGroup, DataExtensionField } from '@erxes/core-contract';
import type { FilterColumn, FilterFields } from '@erxes/plugin-sdk/filter';
import { ORPCError } from '@orpc/server';
import { eq, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { core, TICKET_TIMELINE } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { withOrg } from '#/db/client.ts';
import { FieldValues, FieldValuesPatch } from '#/db/table.ts';
import { tickets } from '#/db/tickets.ts';
import { reads, writesWithCore } from '#/orpc.ts';
import { changeTickets } from './changes.ts';
import { seenTicket, ticketsFor } from './shared.ts';

/** Core's ticket fields, in their order, each with the pipelines its group applies to. */
export const ticketFieldsOf = async (orgId: string) => {
  const client = core.forOrg(orgId);

  const [fields, groups] = await Promise.all([
    client.dataFields.list({ recordType: TICKET_TIMELINE }),
    client.dataFieldGroups.list({ recordType: TICKET_TIMELINE }),
  ]);

  const appliesTo = new Map(groups.data.map((group) => [group.id, group.appliesTo]));

  return fields.data.map((field) => ({
    ...field,
    appliesTo: appliesTo.get(field.groupId ?? '') ?? {},
  }));
};

export type TicketField = Awaited<ReturnType<typeof ticketFieldsOf>>[number];

/**
 * The values core keeps after `patch` on a ticket of `pipelineId`, checked against the Data
 * Extensions fields of `frontline.ticket` whose groups apply to that pipeline and the member's
 * role. With `create`, a member is filing it from the new ticket form, so each required field
 * that form shows needs a value. Called outside the transaction.
 */
export const checkProperties = async (
  orgId: string,
  pipelineId: string,
  current: FieldValues,
  patch: z.infer<typeof FieldValuesPatch>,
  { create = false, userId }: { create?: boolean; userId?: string } = {},
) =>
  Object.keys(patch).length === 0 && !create
    ? current
    : (
        await core.forOrg(orgId).dataValues.check({
          recordType: TICKET_TIMELINE,
          current,
          patch,
          appliesTo: { pipeline: [pipelineId] },
          create,
          userId,
        })
      ).values;

/** The ticket's Data Extensions values by field id, for core's Fields tab. */
const values = reads(PERMISSIONS.channelView)
  .route({ summary: "Get a ticket's field values, keyed by field id" })
  .input(z.object({ id: z.string() }))
  .output(FieldValues)
  .handler(
    async ({ input, context: { tx, member } }) =>
      (await seenTicket(tx, member, input.id)).propertiesData,
  );

/**
 * Saves a patch of values, null to clear one, as a change to the ticket: its status must let
 * the member edit it, and its timeline records it. Values another member saved meanwhile make
 * it a conflict to try again.
 */
const save = writesWithCore(
  PERMISSIONS.channelView,
  z.object({ id: z.string(), patch: FieldValuesPatch }),
  async (member, input) => {
    const ticket = await withOrg(member.orgId, (tx) => seenTicket(tx, member, input.id));

    return {
      current: ticket.propertiesData,
      checked: await checkProperties(
        member.orgId,
        ticket.pipelineId,
        ticket.propertiesData,
        input.patch,
        { userId: member.userId },
      ),
    };
  },
)
  .route({
    summary:
      "Save changes to a ticket's field values, null clears one; conflicts if someone saved meanwhile",
  })
  .output(FieldValues)
  .handler(async ({ input, context: { tx, member, fromCore } }) => {
    const rows = await ticketsFor(tx, member, [input.id]);

    const [locked] = await tx
      .select({ values: tickets.propertiesData })
      .from(tickets)
      .where(eq(tickets.id, input.id))
      .for('update');

    if (!isDeepStrictEqual(locked?.values, fromCore.current))
      throw new ORPCError('CONFLICT', { message: 'The fields changed meanwhile: save again' });

    await changeTickets(tx, member, rows, { properties: fromCore.checked });

    return fromCore.checked;
  });

export const propertyProcedures = { values, save };

/** Where the filter bar names a ticket field: `subject.data.<field key>`, as core's lists do. */
const DATA_FIELD = 'subject.data.';

const pathsOf = (group: ConditionGroup | undefined): string[] =>
  group?.rules.flatMap((part) => ('rules' in part ? pathsOf(part) : [part.path])) ?? [];

/** A field's value on the ticket as SQL of the type its filter compares, null when it has none. */
const columnOf = (field: DataExtensionField): FilterColumn => {
  const value = sql`${tickets.propertiesData} -> ${field.id}`;

  const typed = (jsonType: string, then: SQL) =>
    sql`case when jsonb_typeof(${value}) = ${jsonType} then ${then} end`;

  switch (field.type) {
    case 'number':
    case 'percent':
    case 'rating':
      return { type: 'number', expr: typed('number', sql`(${value})::numeric`) };
    case 'date':
      return {
        type: 'date',
        dateOnly: true,
        expr: typed('string', sql`(${value} #>> '{}')::date`),
      };
    case 'dateTime':
      return { type: 'date', expr: typed('string', sql`(${value} #>> '{}')::timestamptz`) };
    case 'boolean':
      return { type: 'boolean', expr: typed('boolean', sql`(${value})::boolean`) };
    case 'select':
      return { type: 'select', expr: sql`${tickets.propertiesData} ->> ${field.id}` };
    case 'multiSelect':
    case 'textList':
      return {
        type: 'select',
        array: true,
        expr: sql`coalesce(${typed('array', sql`array(select jsonb_array_elements_text(${value}))`)}, '{}'::text[])`,
      };
    default:
      return { type: 'text', expr: sql`${tickets.propertiesData} ->> ${field.id}` };
  }
};

/**
 * The filter bar's rules on ticket fields (`subject.data.<key>`), each compared by the type
 * core gives its field. Asks core only when the filter has one; a key core doesn't know is left
 * out, so the filter refuses it.
 */
export const propertyFilter = async (
  orgId: string,
  filter: ConditionGroup | undefined,
): Promise<FilterFields> => {
  const keys = new Set(
    pathsOf(filter)
      .filter((path) => path.startsWith(DATA_FIELD))
      .map((path) => path.slice(DATA_FIELD.length)),
  );

  if (keys.size === 0) return {};

  const { data } = await core.forOrg(orgId).dataFields.list({ recordType: TICKET_TIMELINE });

  return Object.fromEntries(
    data
      .filter((field) => keys.has(field.key))
      .map((field) => [`${DATA_FIELD}${field.key}`, columnOf(field)]),
  );
};

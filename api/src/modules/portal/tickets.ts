import { DataExtensionCondition } from '@erxes/core-contract/dataExtensionConditions';
import { ORPCError } from '@orpc/server';
import { and, asc, count, eq, type SQL } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { type Tx, withOrg } from '#/db/client.ts';
import { FieldValuesPatch } from '#/db/table.ts';
import { pipelines, tickets } from '#/db/tickets.ts';
import { filesOf } from '../files.ts';
import { firstPageCount, orderOf, PageInput, PageOutput } from '../paging.ts';
import { isEmpty, requiredByConditions, shownByConditions } from '../tickets/conditions.ts';
import { customerFieldsOf, formOf } from '../tickets/customerFields.ts';
import { checkProperties } from '../tickets/properties.ts';
import { fileTicket } from '../tickets/tickets.ts';
import { commentProcedures, portalComments } from './comments.ts';
import { asCustomer, atPortal, receiptOwner } from './customer.ts';
import { lookUp } from './lookup.ts';
import { onPortal, own, readable, shownFields, Ticket, ticketOf, ticketRows } from './rows.ts';

const pipelinesOn = (tx: Tx, portalId: string, more?: SQL) =>
  tx
    .select({
      id: pipelines.id,
      name: pipelines.name,
      description: pipelines.description,
      channelId: pipelines.channelId,
      approvePublic: pipelines.approvePublic,
    })
    .from(pipelines)
    .where(and(onPortal(portalId), more))
    .orderBy(asc(pipelines.name), asc(pipelines.id));

const Condition = DataExtensionCondition.nullable();

const Form = createSelectSchema(pipelines)
  .pick({ id: true, name: true, description: true })
  .extend({
    fields: z.array(
      z.object({
        id: z.string(),
        key: z.string(),
        label: z.string(),
        description: z.string().nullable(),
        type: z.enum(['text', 'textarea', 'number', 'date', 'boolean', 'select', 'multiselect']),
        options: z.array(z.object({ value: z.string(), label: z.string() })),
        required: z.boolean(),
        visibleWhen: Condition,
        hiddenWhen: Condition,
        requiredWhen: Condition,
      }),
    ),
  });

/** What a customer fills in to file a ticket, in each pipeline the portal is on. */
const ticketForms = atPortal
  .route({
    method: 'GET',
    path: '/ticket-forms',
    summary: 'List the kinds of ticket customers file here, each with the fields it asks for',
  })
  .output(z.object({ forms: z.array(Form) }))
  .handler(async ({ context: { call } }) => {
    const fields = await customerFieldsOf(call.orgId);
    const rows = await withOrg(call.orgId, (tx) => pipelinesOn(tx, call.portalId));

    return { forms: rows.map((row) => ({ ...row, fields: formOf(fields, row.id) })) };
  });

const order = orderOf(tickets);

const list = asCustomer
  .route({
    method: 'GET',
    path: '/me/tickets',
    summary: "List the customer's tickets, newest first, a page at a time",
  })
  .input(z.object({ ...PageInput, limit: PageInput.limit.default(20) }))
  .output(z.object({ tickets: z.array(Ticket), ...PageOutput }))
  .handler(async ({ input: { cursor, limit }, context: { customer } }) => {
    const fields = await shownFields(customer.orgId);

    const { items, ...page } = await withOrg(customer.orgId, async (tx) => {
      const rows = await ticketRows(tx, fields)
        .where(own(customer, order.after(cursor)))
        .orderBy(...order.orderBy)
        .limit(limit + 1);

      const totalCount = await firstPageCount(cursor, () =>
        tx
          .select({ value: count() })
          .from(tickets)
          .innerJoin(pipelines, eq(pipelines.id, tickets.pipelineId))
          .where(own(customer)),
      );

      return { ...(await order.page(tx, rows, limit)), totalCount };
    });

    return {
      tickets: await Promise.all(items.map((ticket) => readable(customer.orgId, ticket))),
      ...page,
    };
  });

const get = asCustomer
  .route({ method: 'GET', path: '/me/tickets/{id}', summary: "Get one of the customer's tickets" })
  .input(z.object({ id: z.string().max(100) }))
  .output(Ticket)
  .handler(({ input, context: { customer } }) => ticketOf(customer, input.id));

/**
 * The answers `given` to the fields that show on `form`: BAD_REQUEST for a field it doesn't ask
 * for, such as one kept to the team, or a required one left empty.
 */
const answersTo = (form: ReturnType<typeof formOf>, given: z.infer<typeof FieldValuesPatch>) => {
  if (Object.keys(given).some((id) => !form.some((field) => field.id === id)))
    throw new ORPCError('BAD_REQUEST', { message: 'Fill in only the fields the form asks for' });

  const shown = shownByConditions(form, given);

  const missing = shown.find(
    (field) => requiredByConditions(field, shown, given) && isEmpty(given[field.id]),
  );

  if (missing) throw new ORPCError('BAD_REQUEST', { message: `${missing.label} is required` });

  return Object.fromEntries(
    Object.entries(given).filter(([id]) => shown.some((field) => field.id === id)),
  );
};

/** The customer files a ticket in a pipeline their portal is on. */
const create = asCustomer
  .route({
    method: 'POST',
    path: '/me/tickets',
    successStatus: 201,
    summary: 'File a ticket for the customer',
    description:
      'Upload files first, one `POST /portal/v1/me/files` each: the bytes as the body, their type in `Content-Type` and their URI-encoded name in `X-File-Name`. It answers `{ name, type, size, receipt }`; pass the receipts as `files`.',
  })
  .input(
    z.object({
      /** A form's `id`. */
      pipelineId: z.string().max(100),
      name: z.string().trim().min(1, 'Name the ticket').max(500),
      description: z.string().trim().max(10_000).default(''),
      /** The receipts of the customer's uploads. */
      files: z.array(z.string().max(4000)).max(20).default([]),
      /** The form's fields, by id; a choice by its `value`. */
      propertiesData: FieldValuesPatch.default({}),
    }),
  )
  .output(Ticket)
  .handler(async ({ input, context: { customer } }) => {
    const { pipelineId, files, propertiesData, ...fields } = input;
    const { orgId, portalId, customerId } = customer;

    const [pipeline] = await withOrg(orgId, (tx) =>
      pipelinesOn(tx, portalId, eq(pipelines.id, pipelineId)),
    );

    if (!pipeline) throw new ORPCError('BAD_REQUEST', { message: 'Pick a ticket form' });

    const attachments = await filesOf(receiptOwner(customer), files);

    if (!attachments) throw new ORPCError('BAD_REQUEST', { message: 'Attach the file again' });

    const form = formOf(await customerFieldsOf(orgId), pipelineId);
    const answers = answersTo(form, propertiesData);
    const values = await checkProperties(orgId, pipelineId, {}, answers);

    const id = await withOrg(orgId, (tx) =>
      fileTicket(tx, { orgId, userId: null }, pipeline, {
        ...fields,
        propertiesData: values,
        attachments,
        customerId,
        isPublic: !pipeline.approvePublic,
      }),
    );

    return ticketOf(customer, id);
  });

/** The portal's procedures, at `/portal/v1`: its customers' own are under `/me`. */
export const portalRouter = {
  ticketForms,
  tickets: { lookUp, comments: portalComments },
  me: { tickets: { list, get, create }, comments: commentProcedures },
};

import { core } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { logger } from '#/logger.ts';
import { z } from 'zod';
import { messenger } from './adapter.ts';
import type { Visitor } from './session.ts';
import { splitValues, track, TrackedInput } from './tracked.ts';

/** What the website tells about the visitor beside who they are. */
export const VisitorData = z.object({
  /** Values about the customer by key: a Data Extensions field's key fills it, the rest is tracked. */
  values: TrackedInput.optional(),
  /** The company they are with: found by its name, else made with the rest. */
  company: z
    .object({
      name: z.string().trim().min(1).max(200),
      website: z.url().max(500).optional(),
      /** Values about the company, as the customer's. */
      values: TrackedInput.optional(),
    })
    .optional(),
});

export type VisitorData = z.infer<typeof VisitorData>;

/**
 * The organisation's company named `name`, any case, or a new one with the website's data: its
 * fields' values through core, the rest tracked here. An existing company keeps its data.
 */
const companyFor = async (
  orgId: string,
  { name, website, values }: NonNullable<VisitorData['company']>,
) => {
  const client = core.forOrg(orgId);
  const { data } = await client.companies.list({ search: name, limit: 20 });
  const found = data.find((company) => company.primaryName.toLowerCase() === name.toLowerCase());

  if (found) return found;

  const company = await client.companies.create({
    primaryName: name,
    names: [name],
    website,
    source: messenger.kind,
  });

  if (!values) return company;

  // Core names its company fields only in a company's values, so the new one's tell them apart.
  const { fields, tracked } = splitValues(
    values,
    (await client.companies.get({ id: company.id })).values,
  );

  if (Object.keys(fields).length > 0)
    await client.companies.update({ id: company.id, values: fields });

  await withOrg(orgId, (tx) =>
    track(tx, {
      orgId,
      recordType: 'company',
      recordId: company.id,
      values: tracked,
      fillOnly: false,
    }),
  );

  return company;
};

/** Whether a field holds nothing yet. */
const unset = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

/**
 * The visitor's values, and the company they work at, found or made. A key of one of core's
 * customer fields fills that field, any other is tracked here. A signed-in customer's hash sits
 * in the website's page, where anyone may read it and send other values, so on that customer the
 * website's values only fill what is blank, never replace or clear it. The visitor's own lead
 * takes them all.
 */
const saveOn = async (visitor: Visitor, { values, company }: VisitorData) => {
  const client = core.forOrg(visitor.orgId);
  const { orgId, customerId: id, verified } = visitor;

  if (values) {
    // Core names its customer fields only in a customer's values: every key, set or not.
    const held = (await client.customers.get({ id })).values;
    const { fields, tracked } = splitValues(values, held);
    const fill = Object.entries(fields).filter(([key]) => !verified || unset(held[key]));

    // Saved first, so a field value core refuses loses none of them.
    if (Object.keys(tracked).length > 0)
      await withOrg(orgId, (tx) =>
        track(tx, {
          orgId,
          recordType: 'customer',
          recordId: id,
          values: tracked,
          fillOnly: verified,
        }),
      );

    if (fill.length > 0) await client.customers.update({ id, values: Object.fromEntries(fill) });
  }

  if (company)
    await client.customers.linkCompany({ id, companyId: (await companyFor(orgId, company)).id });
};

/**
 * Saves the website's data on the visitor's customer: their own lead, or the customer the website
 * signed them in as. An existing company never takes the website's data. Core checks the values;
 * a refusal is logged and the visit goes on.
 */
export const saveVisitorData = async (visitor: Visitor, data: VisitorData) => {
  await saveOn(visitor, data).catch((error: unknown) =>
    logger.warn(
      { err: error, orgId: visitor.orgId, integrationId: visitor.integrationId },
      "the visitor's data was not saved",
    ),
  );
};

import type * as CoreModule from '#/core.ts';

type Values = Record<string, unknown>;

// Tests of the inbox's list never reach core: each visitor becomes a customer of this stand-in,
// a search finds the customers a test sets, `ada@e2e.test` is a customer already, Acme is a
// company already, a field check applies the patch, and notifications go nowhere. Changes to
// customers and new companies are kept for the test to read. `vi.mock` loads this module before
// the app, so it imports nothing of the app's.
export const created = {
  customers: 0,
  searches: new Map<string, string[]>(),
  updates: [] as { id: string; primaryEmail?: string; values?: Values }[],
  companies: [] as { primaryName: string; values?: Values }[],
  links: [] as { id: string; companyId: string }[],
};

export const coreStandIn = (actual: typeof CoreModule) => ({
  ...actual,
  core: {
    ...actual.core,
    forOrg: () => ({
      customers: {
        create: async () => {
          created.customers += 1;

          return { id: `customer-${created.customers}` };
        },
        // Core's matches, `limit` at a time, among `ids` when they're given.
        list: async ({ search, ids, limit }: { search: string; ids?: string; limit: number }) => {
          const all = created.searches.get(search) ?? [];
          const hits = ids ? all.filter((id) => ids.split(',').includes(id)) : all;

          return {
            data: hits.slice(0, limit).map((id) => ({ id })),
            pageInfo: { hasNextPage: hits.length > limit },
          };
        },
        findOrCreate: async ({ primaryEmail }: { primaryEmail?: string }) =>
          primaryEmail === 'ada@e2e.test'
            ? { customer: { id: 'customer-ada' }, created: false }
            : { customer: { id: `lead-${primaryEmail}` }, created: true },
        // Customers have the field `plan`, companies `size`: core answers every key, set or not.
        get: async ({ id }: { id: string }) => ({ id, values: { plan: null } }),
        update: async (input: { id: string; primaryEmail?: string; values?: Values }) => {
          created.updates.push(input);

          return { id: input.id };
        },
        linkCompany: async (input: { id: string; companyId: string }) => {
          created.links.push(input);

          return { ok: true };
        },
      },
      companies: {
        list: async () => ({ data: [{ id: 'company-acme', primaryName: 'Acme' }] }),
        create: async (input: { primaryName: string; values?: Values }) => {
          created.companies.push(input);

          return { id: `company-${input.primaryName}`, primaryName: input.primaryName };
        },
        get: async ({ id }: { id: string }) => ({ id, values: { size: null } }),
        update: async ({ id, values }: { id: string; values: Values }) => {
          const company = created.companies.find(
            ({ primaryName }) => id === `company-${primaryName}`,
          );

          if (company) company.values = values;

          return { id };
        },
      },
      dataValues: {
        check: async ({ current, patch }: { current: Values; patch: Values }) => ({
          values: Object.fromEntries(
            Object.entries({ ...current, ...patch }).filter(([, value]) => value !== null),
          ),
        }),
      },
      notifications: { create: async () => ({ ok: true }) },
    }),
  },
});

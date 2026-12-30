import type * as Sdk from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import type * as CoreModule from '#/core.ts';

// Tests never reach core. Ann is a customer already, on the silver plan, and no one else may
// have her email; another email or phone finds a new lead. Customers have the fields `plan` and
// `city`, companies `industry`; the companies made and linked are kept for the test to read. Changes to customers, messages to core's agents and the conversations an agent
// restarted are kept for the test to read. An agent's runs are the messages it got, each answered
// and its one API call refused. `vi.mock` loads this module before the app, so it imports nothing
// of the app's.
export const core = {
  // Core refuses a message with this text, as when another server runs the conversation.
  refused: 'Is anyone there?',
  customers: 0,
  updates: [] as { id: string; primaryEmail?: string; values?: Record<string, unknown> }[],
  companies: [] as { id: string; primaryName: string; values?: Record<string, unknown> }[],
  links: [] as { id: string; companyId: string }[],
  submitted: [] as Record<string, unknown>[],
  restarted: [] as Record<string, unknown>[],
  // The agents made in core, or null while the owner hasn't approved that frontline reads them.
  agents: null as Record<string, unknown>[] | null,
  // What the team taught them, by agent; core fails to read what they were taught while `down`.
  skills: {} as Record<string, { name: string; description: string; instructions: string }[]>,
  memories: {} as Record<string, { content: string; customerId: string | null }[]>,
  down: false,
  // What frontline's agents asked a person, and what frontline told core of each: core answers a
  // yes with `done` and a no with `declined`, once.
  approvals: [] as (Chat & { id: string; status: string } & Record<string, unknown>)[],
  decided: [] as Record<string, unknown>[],
  notified: [] as Record<string, unknown>[],
  // The jobs frontline asked core to run later.
  jobs: [] as unknown[],
};

/** The runs of an agent that got `messages`, newest first: each answered, its one API call refused. */
const runsOf = (messages: Record<string, unknown>[]) =>
  messages
    .map(({ text }) => ({
      at: '2026-11-24T10:00:00.000Z',
      text: String(text),
      answer: 'We do.',
      model: 'claude-sonnet-5-5',
      status: 'done',
      failure: null,
      handedOff: null,
      calls: [
        {
          id: 'call-1',
          tool: 'callApi',
          procedure: 'orders.list',
          query: null,
          ok: false,
          status: 403,
          code: 'FORBIDDEN',
          message: 'The key may not list orders',
          permission: 'orders.view',
          lacking: 'agent',
        },
      ],
    }))
    .toReversed();

/** A conversation with one of frontline's own agents. */
type Chat = { key: string; instance: string; conversation: string };

/** The conversation `key` of core's agent `id`, as core keeps it: 404 until a message went into it. */
const chatOf = (id: string, key: string) => {
  const got = core.submitted.filter((each) => each.id === id && each.key === key);

  if (got.length === 0) throw new ORPCError('NOT_FOUND', { message: 'No such agent conversation' });

  return got;
};

export const coreStandIn = (actual: typeof CoreModule) => ({
  ...actual,
  core: {
    ...actual.core,
    forOrg: () => ({
      customers: {
        create: async () => {
          core.customers += 1;

          return { id: `customer-${core.customers}` };
        },
        findOrCreate: async ({ primaryEmail }: { primaryEmail?: string }) =>
          primaryEmail === 'ann@example.com'
            ? { customer: { id: 'customer-ann' }, created: false }
            : { customer: { id: `lead-${primaryEmail}` }, created: true },
        // Every field's key, as core answers a customer's values.
        get: async ({ id }: { id: string }) => ({
          id,
          values: { plan: id === 'customer-ann' ? 'silver' : null, city: null },
        }),
        // Ann's email is hers: core refuses it on any other customer, as its unique index does.
        update: async (change: (typeof core.updates)[number]) => {
          if (change.primaryEmail === 'ann@example.com' && change.id !== 'customer-ann')
            throw new ORPCError('TAKEN', {
              status: 409,
              message: 'A customer with this email already exists',
              data: { field: 'primaryEmail' },
            });

          core.updates.push(change);

          return { id: change.id };
        },
        linkCompany: async (link: { id: string; companyId: string }) => {
          core.links.push(link);

          return { ok: true };
        },
      },
      companies: {
        list: async () => ({ data: core.companies }),
        create: async (input: { primaryName: string; values?: Record<string, unknown> }) => {
          const company = { ...input, id: `company-${core.companies.length + 1}` };

          core.companies.push(company);

          return company;
        },
        get: async ({ id }: { id: string }) => ({ id, values: { industry: null } }),
        update: async ({ id, values }: { id: string; values: Record<string, unknown> }) => {
          const company = core.companies.find((each) => each.id === id);

          if (company) company.values = values;

          return { id };
        },
      },
      notifications: {
        create: async (notice: Record<string, unknown>) => {
          core.notified.push(notice);

          return { ok: true };
        },
      },
      users: {
        // Everyone asked about holds the permission.
        list: async ({ ids = '' }: { ids?: string }) => ({
          data: ids.split(',').map((id) => ({ id })),
        }),
      },
      agents: {
        list: async () => {
          if (!core.agents)
            throw new ORPCError('FORBIDDEN', {
              status: 403,
              message: 'frontline needs agents:run',
            });

          return { data: core.agents };
        },
        skills: async ({ id }: { id: string }) => {
          if (core.down) throw new Error('core is down');

          return { own: core.skills[id] ?? [] };
        },
        memories: async ({ id }: { id: string }) => ({ data: core.memories[id] ?? [] }),
        submit: async (input: Record<string, unknown>) => {
          if (input.text === core.refused) throw new Error('ASSISTANT_BUSY');

          core.submitted.push(input);

          return { ok: true };
        },
        runs: async ({ id, key }: { id: string; key: string }) => ({
          data: [
            {
              key,
              plugin: 'frontline',
              customerId: null,
              runs: runsOf(chatOf(id, key)),
            },
          ],
        }),
        restart: async (input: { id: string; key: string }) => {
          chatOf(input.id, input.key);
          core.restarted.push(input);

          return { ok: true };
        },
        pluginSubmit: async (input: Record<string, unknown>) => {
          if (input.text === core.refused) throw new Error('ASSISTANT_BUSY');

          core.submitted.push(input);

          return { ok: true };
        },
        pluginRuns: async ({ instance, conversation }: Chat) => ({
          data: runsOf(
            core.submitted.filter(
              (each) => each.instance === instance && each.conversation === conversation,
            ),
          ),
        }),
        pluginApprovals: async ({ instance, conversation }: Chat) => ({
          data: core.approvals.filter(
            (each) => each.instance === instance && each.conversation === conversation,
          ),
        }),
        pluginDecide: async (input: { id: string; decision: string; resume: boolean }) => {
          const asked = core.approvals.find((each) => each.id === input.id);

          if (asked?.status !== 'waiting') return { ...asked, decided: false, resumed: false };

          core.decided.push(input);
          asked.status = input.decision === 'approve' ? 'done' : 'declined';

          return { ...asked, decided: true, resumed: input.resume };
        },
        pluginRestart: async (input: Chat) => {
          core.restarted.push(input);

          return { ok: true };
        },
      },
    }),
  },
});

// Core signs each event delivery; here the token `core-event` stands for its signature.
export const sdkStandIn = (actual: typeof Sdk) => ({
  ...actual,
  enqueueJob: async (_tx: unknown, job: unknown) => {
    core.jobs.push(job);
  },
  verifyCoreEvent: async (authorization: string | undefined, raw: string) => {
    if (authorization !== 'Bearer core-event') throw new Error('not signed by core');

    return actual.DeliveredEvent.parse(JSON.parse(raw));
  },
});

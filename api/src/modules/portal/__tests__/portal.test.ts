import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { corePortals, coreTicketFields } from '#/test/coreUnits.ts';
import { only } from '#/test/filter.ts';
import { servePortal } from '#/test/portal.ts';
import type * as FilesModule from '../../files.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('#/test/coreUnits.ts')).unitsStandIn(await importOriginal()),
);

// Core's storage: keeps what a customer uploads under the name they gave it.
vi.mock('#/modules/files.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof FilesModule>()),
  storeFile: async (_orgId: string, file: { name: string; contentType: string }) => ({
    url: '/core/v1/files/uploaded/download',
    name: file.name,
    type: file.contentType,
    size: 3,
  }),
  readFile: async (_orgId: string, id: string) => {
    const body = new Blob([id]);

    return { name: id, contentType: 'image/png', size: body.size, body: body.stream() };
  },
}));

const { api, cityOf, issued } = servePortal();

beforeEach(() => {
  corePortals.all = [
    { id: 'app', name: 'City app' },
    { id: 'shop', name: 'Shop' },
  ];
});

afterEach(() => {
  corePortals.attached = [];
  corePortals.approved = true;
  coreTicketFields.guarded = [];
  coreTicketFields.required = [];
  coreTicketFields.seatsPipelineIds = [];
});

const Filed = z.object({ id: z.string(), attachments: z.array(z.object({ url: z.string() })) });

const Page = z.object({
  tickets: z.array(z.object({ id: z.string(), name: z.string() })),
  nextCursor: z.string().nullable(),
});

const namesOf = (body: unknown) => Page.parse(body).tickets.map((ticket) => ticket.name);

describe('portal tickets', () => {
  it('takes a ticket from a signed-in customer, with fields and files, and shows it to them', async () => {
    const { owner, id, as } = await cityOf('org-pt-file');
    const ann = await as('ann');
    const { status, receipt } = await ann.upload('лаmp.png');

    expect(status).toBe(201);

    const filed = await ann.file({
      pipelineId: id,
      name: 'Broken street light',
      description: 'The lamp is out',
      files: [receipt],
      propertiesData: { size: 'S' },
    });

    expect(filed.status).toBe(201);

    const { id: ticketId, attachments } = Filed.parse(filed.body);

    const any: unknown = expect.any(String);

    const shown = {
      id: ticketId,
      number: null,
      name: 'Broken street light',
      description: 'The lamp is out',
      pipelineId: id,
      pipeline: 'Requests',
      status: 'New',
      statusType: 1,
      statusColor: '#3B82F6',
      statusChangedAt: any,
      createdAt: any,
      isPublic: false,
      attachments: [{ url: any, name: 'лаmp.png', type: 'image/png', size: 3 }],
      fields: [{ id: 'size', label: 'Size', type: 'select', value: 'Small' }],
      comments: [],
    };

    // The whole body, so nothing of the team's reaches a customer unnoticed.
    expect(filed.body).toEqual(shown);
    expect((await ann.get(`/me/tickets/${ticketId}`)).body).toEqual(shown);
    expect((await ann.get('/me/tickets')).body).toMatchObject({
      tickets: [{ id: ticketId }],
      nextCursor: null,
    });
    expect(await owner.tickets.get({ id: ticketId })).toMatchObject({
      customerId: 'ann',
      createdBy: null,
      propertiesData: { size: 'S' },
    });

    // Its photo opens by its own address, which an <img> loads with no header.
    const photo = await fetch(
      (attachments[0]?.url ?? '').replace('http://localhost:3399', api.url('')),
    );

    expect(photo.status).toBe(200);
    expect(photo.headers.get('content-type')).toBe('image/png');
    expect((await fetch(api.url('/portal/v1/files/made-up'))).status).toBe(404);
  });

  it('shows a customer their own tickets alone, in pages, with what the team answered', async () => {
    const { owner, channel, id, as } = await cityOf('org-pt-own');
    const ann = await as('ann');
    const bob = await as('bob');

    for (const name of ['First', 'Second']) await ann.file({ pipelineId: id, name });

    const { id: bobs } = Filed.parse((await bob.file({ pipelineId: id, name: 'Bob' })).body);

    // What the team files for the customer shows too, but not from a pipeline the portal isn't on.
    const call = await owner.tickets.create({ pipelineId: id, name: 'Called', customerId: 'ann' });
    const other = await owner.pipelines.create({ channelId: channel.id, name: 'Internal' });

    await owner.tickets.create({ pipelineId: other.id, name: 'Secret', customerId: 'ann' });
    await owner.tickets.addComment({ ticketId: call.id, body: 'On our way' });

    const first = await ann.get('/me/tickets?limit=2');

    expect(namesOf(first.body)).toEqual(['Called', 'Second']);
    expect(first.body).toMatchObject({
      totalCount: 3,
      tickets: [{ comments: [{ body: 'On our way' }] }, { comments: [] }],
    });

    const { nextCursor } = Page.parse(first.body);

    expect(namesOf((await ann.get(`/me/tickets?limit=2&cursor=${nextCursor}`)).body)).toEqual([
      'First',
    ]);
    expect((await ann.get(`/me/tickets/${bobs}`)).status).toBe(404);
    expect(namesOf((await bob.get('/me/tickets')).body)).toEqual(['Bob']);

    // The same customer at another portal of the organisation sees none of these.
    expect(namesOf((await (await as('ann', 'shop')).get('/me/tickets')).body)).toEqual([]);

    await owner.tickets.update({ id: call.id, state: 'archived' });
    expect(namesOf((await ann.get('/me/tickets')).body)).toEqual(['Second', 'First']);
  });

  it('lists the forms of the pipelines the portal is on, to anyone with the app', async () => {
    const { owner, channel, id, as } = await cityOf('org-pt-forms');

    await owner.pipelines.create({ channelId: channel.id, name: 'Internal' });
    coreTicketFields.required = ['size'];
    coreTicketFields.guarded = ['labels'];
    coreTicketFields.seatsPipelineIds = ['another'];

    const visitor = await as();

    expect((await visitor.get('/ticket-forms')).body).toEqual({
      forms: [
        {
          id,
          name: 'Requests',
          description: null,
          fields: [
            {
              id: 'size',
              key: 'size',
              label: 'Size',
              description: null,
              type: 'select',
              options: [
                { value: 'S', label: 'Small' },
                { value: 'M', label: 'Medium' },
                { value: 'vip', label: 'VIP' },
              ],
              required: true,
              visibleWhen: null,
              hiddenWhen: null,
              requiredWhen: null,
            },
          ],
        },
      ],
    });
    expect((await (await as(undefined, 'shop')).get('/ticket-forms')).body).toEqual({ forms: [] });
  });

  it('refuses a ticket with a field missing, unknown or kept to the team', async () => {
    const { owner, channel, id, as } = await cityOf('org-pt-refused');
    const other = await owner.pipelines.create({ channelId: channel.id, name: 'Internal' });
    const ann = await as('ann');
    const bob = await as('bob');
    const { receipt } = await bob.upload('bob.png');
    const ticket = { pipelineId: id, name: 'Light' };

    const refused = async (body: Record<string, unknown>) => {
      const { status, body: answer } = await ann.file({ ...ticket, ...body });

      return { status, ...z.object({ message: z.string() }).parse(answer) };
    };

    coreTicketFields.required = ['size'];
    expect(await refused({})).toEqual({ status: 400, message: 'Size is required' });
    coreTicketFields.required = [];

    coreTicketFields.guarded = ['labels'];
    expect((await refused({ propertiesData: { labels: ['vip'] } })).status).toBe(400);
    expect((await refused({ propertiesData: { made: 'up' } })).status).toBe(400);
    expect((await refused({ name: ' ' })).status).toBe(400);
    // Another's file, and a pipeline the portal isn't on.
    expect((await refused({ files: [receipt] })).message).toBe('Attach the file again');
    expect((await refused({ pipelineId: other.id })).status).toBe(400);
    expect(namesOf((await ann.get('/me/tickets')).body)).toEqual([]);
  });

  it('refuses whoever is not signed in to the portal', async () => {
    const { id, as } = await cityOf('org-pt-strangers');
    const visitor = await as();

    expect((await visitor.get('/me/tickets')).status).toBe(401);
    expect((await visitor.file({ pipelineId: id, name: 'Light' })).status).toBe(401);
    expect((await visitor.upload('lamp.png')).status).toBe(401);
    expect((await fetch(api.url('/portal/v1/ticket-forms'))).status).toBe(401);

    // A customer of one portal, calling with another's token.
    const mixed = await fetch(api.url('/portal/v1/me/tickets'), {
      headers: {
        'x-portal-token': await issued().portal('org-pt-strangers', 'shop'),
        authorization: `Bearer ${await issued().customer('org-pt-strangers', 'app', 'ann')}`,
      },
    });

    expect(mixed.status).toBe(401);

    // A web page elsewhere, with a key traded on the portal's own address.
    const elsewhere = await fetch(api.url('/portal/v1/ticket-forms'), {
      headers: {
        origin: 'https://evil.test',
        'x-portal-token': await issued().portal('org-pt-strangers', 'app', 'https://city.test'),
      },
    });

    expect(elsewhere.status).toBe(403);
  });

  it("keeps a customer's ticket out of the public list until the team shows it", async () => {
    const { owner, id, as } = await cityOf('org-pt-approve');
    const ann = await as('ann');

    await owner.pipelines.update({ id, publicTickets: true });

    const { pathname } = new URL((await owner.pipelines.publicAddress({ id })).url);
    const publicly = async () => namesOf((await api.get(pathname)).body);

    const file = async (name: string) =>
      Filed.parse((await ann.file({ pipelineId: id, name })).body).id;

    const held = await file('Held');

    await owner.tickets.create({ pipelineId: id, name: 'From the team' });

    expect(await publicly()).toEqual(['From the team']);
    expect((await api.get(`${pathname}/${held}`)).status).toBe(404);
    expect((await ann.get(`/me/tickets/${held}`)).body).toMatchObject({ isPublic: false });

    const { tickets } = await owner.tickets.list({ filter: only('subject.isPublic', 'false') });

    expect(tickets.map((ticket) => ticket.id)).toEqual([held]);

    await owner.tickets.update({ id: held, isPublic: true });
    expect(await publicly()).toEqual(['From the team', 'Held']);
    expect((await ann.get(`/me/tickets/${held}`)).body).toMatchObject({ isPublic: true });

    // With approval off, the next one shows at once.
    await owner.pipelines.update({ id, approvePublic: false });
    await file('At once');
    expect(await publicly()).toEqual(['At once', 'From the team', 'Held']);

    // Turned on again, what already shows stays.
    await owner.pipelines.update({ id, approvePublic: true });
    expect(await publicly()).toEqual(['At once', 'From the team', 'Held']);
  });

  it('documents itself for the people who build the apps', async () => {
    const { body } = await api.get('/api/openapi/portal.json');

    expect(
      Object.keys(z.object({ paths: z.record(z.string(), z.unknown()) }).parse(body).paths),
    ).toEqual(
      expect.arrayContaining([
        '/portal/v1/ticket-forms',
        '/portal/v1/me/tickets',
        '/portal/v1/me/tickets/{id}',
      ]),
    );
  });
});

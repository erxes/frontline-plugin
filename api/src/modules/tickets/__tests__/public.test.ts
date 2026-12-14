import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { coreTicketFields } from '#/test/coreUnits.ts';
import { serve } from '#/test/http.ts';
import { clientAs } from '#/test/member.ts';
import type * as FilesModule from '../../files.ts';

// Core checks a new ticket's fields.
vi.mock('#/core.ts', async (importOriginal) =>
  (await import('#/test/coreUnits.ts')).unitsStandIn(await importOriginal()),
);

// Core's storage: any file it is asked for, as an image.
vi.mock('#/modules/files.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof FilesModule>()),
  readFile: async () => {
    const body = new Blob(['png']);

    return { name: 'a.png', contentType: 'image/png', size: body.size, body: body.stream() };
  },
}));

const api = serve('');

/** A photo on core's storage, at the address core gives it, which only members open. */
const photo = (id: string) => ({
  url: `/core/v1/files/${id}/download`,
  name: `${id}.png`,
  type: 'image/png',
  size: 3,
});

const Page = z.object({
  tickets: z.array(z.object({ id: z.string(), name: z.string() })),
  nextCursor: z.string().nullable(),
});

/** A pipeline that shows its tickets publicly, and the path its address names. */
const publicPipeline = async (orgId: string) => {
  const owner = clientAs(orgId);
  const channel = await owner.channels.create({ name: 'Support', memberIds: ['teammate'] });
  const { id } = await owner.pipelines.create({ channelId: channel.id, name: 'Requests' });

  await owner.pipelines.update({ id, publicTickets: true });

  const { url } = await owner.pipelines.publicAddress({ id });

  return { owner, channel, id, path: new URL(url).pathname };
};

/** A paragraph of the member editor's blocks, which starts by mentioning a member. */
const line = (text: string) => ({
  type: 'paragraph',
  content: [
    { type: 'mention', props: { _id: 'user-ann', fullName: 'Ann Member' } },
    { type: 'text', text, styles: {} },
  ],
});

const statusOf = async (path: string) => (await fetch(api.url(path))).status;

const namesOf = (body: unknown) => Page.parse(body).tickets.map((ticket) => ticket.name);

afterEach(() => {
  coreTicketFields.guarded = [];
  coreTicketFields.seatsPipelineIds = [];
});

describe('public tickets', () => {
  it('shows anyone the tickets of a pipeline turned public, without naming the customer or a member', async () => {
    const { owner, id, path } = await publicPipeline('org-tp-read');

    const ticket = await owner.tickets.create({
      pipelineId: id,
      name: 'Broken street light',
      description: 'The lamp by the gate is out',
      customerId: 'customer-ann',
      assigneeId: 'teammate',
    });

    const shown = {
      id: ticket.id,
      number: null,
      name: 'Broken street light',
      description: 'The lamp by the gate is out',
      status: 'New',
      statusType: 1,
      statusColor: '#3B82F6',
      statusChangedAt: ticket.statusChangedAt.toISOString(),
      createdAt: ticket.createdAt.toISOString(),
      attachments: [],
      fields: [],
      commentCount: 0,
    };

    // The whole body, so a new column can't reach the public unnoticed.
    expect(await api.get(path)).toEqual({
      status: 200,
      body: { tickets: [shown], nextCursor: null, totalCount: 1 },
    });
    expect(await api.get(`${path}/${ticket.id}`)).toEqual({ status: 200, body: shown });
    expect((await api.get(`${path}/nothing`)).status).toBe(404);
  });

  it("shows a description as text, whether a customer typed it or a member's editor did", async () => {
    const { owner, id, path } = await publicPipeline('org-tp-described');

    const description = JSON.stringify([line('The lamp is out.'), line('Since Monday.')]);
    const ticket = await owner.tickets.create({ pipelineId: id, name: 'Light', description });
    const one = { description: 'The lamp is out.\nSince Monday.' };

    expect((await api.get(`${path}/${ticket.id}`)).body).toMatchObject(one);
    expect((await api.get(path)).body).toMatchObject({ tickets: [one] });
  });

  it('shows the photos and files on a ticket, at addresses anyone opens', async () => {
    const { owner, id, path } = await publicPipeline('org-tp-files');
    const attachments = [photo('lamp')];
    const ticket = await owner.tickets.create({ pipelineId: id, name: 'Light', attachments });
    const lamp = `${path}/${ticket.id}/files/lamp`;
    const one = { attachments: [{ ...photo('lamp'), url: `http://localhost:3399${lamp}` }] };

    expect((await api.get(path)).body).toMatchObject({ tickets: [one] });
    expect((await api.get(`${path}/${ticket.id}`)).body).toMatchObject(one);

    const opened = await fetch(api.url(lamp));

    expect(opened.status).toBe(200);
    expect(opened.headers.get('content-type')).toBe('image/png');
    // No longer than the list, so a photo stops showing when its ticket does.
    expect(opened.headers.get('cache-control')).toBe('public, max-age=60');
    expect(await opened.text()).toBe('png');
  });

  it('opens no file but those on the public ticket it names', async () => {
    const { owner, channel, id, path } = await publicPipeline('org-tp-closed');
    const other = await publicPipeline('org-tp-closed-other');
    const whistle = await owner.pipelines.create({ channelId: channel.id, name: 'Whistle' });

    const filed = (pipelineId: string, file: string) =>
      owner.tickets.create({ pipelineId, name: file, attachments: [photo(file)] });

    const ticket = await filed(id, 'lamp');
    const secret = await filed(whistle.id, 'secret');
    const lamp = `${path}/${ticket.id}/files/lamp`;

    expect(await statusOf(`${path}/${ticket.id}/files/secret`)).toBe(404);
    expect(await statusOf(`${path}/${secret.id}/files/secret`)).toBe(404);
    expect(await statusOf(lamp.replace(id, whistle.id))).toBe(404);
    expect(await statusOf(lamp.replace(path, other.path))).toBe(404);
    expect(await statusOf(lamp)).toBe(200);

    await owner.tickets.update({ id: ticket.id, state: 'archived' });
    expect(await statusOf(lamp)).toBe(404);

    await owner.tickets.update({ id: ticket.id, state: 'active' });
    await owner.pipelines.update({ id, publicTickets: false });
    expect(await statusOf(lamp)).toBe(404);
  });

  it('shows the fields the pipeline picks, by the names and choices people read', async () => {
    const { owner, id, path } = await publicPipeline('org-tp-fields');
    const propertiesData = { size: 'S', seats: 4, labels: ['vip', 'M'] };

    coreTicketFields.seatsPipelineIds = [id];

    const ticket = await owner.tickets.create({ pipelineId: id, name: 'Full', propertiesData });

    await owner.tickets.create({ pipelineId: id, name: 'Empty' });

    const fieldsOf = async () =>
      z.object({ fields: z.unknown() }).parse((await api.get(`${path}/${ticket.id}`)).body).fields;

    // None until an admin picks them, and then those alone, in core's order.
    expect(await fieldsOf()).toEqual([]);
    await owner.pipelines.update({ id, publicFieldIds: ['labels', 'size', 'gone'] });

    const shown = [
      { id: 'size', label: 'Size', type: 'select', value: 'Small' },
      { id: 'labels', label: 'Labels', type: 'multiSelect', value: ['VIP', 'Medium'] },
    ];

    expect(await fieldsOf()).toEqual(shown);
    expect((await api.get(path)).body).toMatchObject({
      tickets: [
        { name: 'Empty', fields: [] },
        { name: 'Full', fields: shown },
      ],
    });
  });

  it('never shows a field core keeps to a role, or one of another pipeline', async () => {
    const { owner, channel, id, path } = await publicPipeline('org-tp-guarded');
    const other = await owner.pipelines.create({ channelId: channel.id, name: 'Other' });
    const propertiesData = { size: 'S', seats: 4, labels: ['vip'] };

    coreTicketFields.seatsPipelineIds = [id];
    await owner.pipelines.update({ id, publicFieldIds: ['size', 'seats', 'labels'] });
    await owner.tickets.create({ pipelineId: id, name: 'Full', propertiesData });

    coreTicketFields.guarded = ['size'];
    coreTicketFields.seatsPipelineIds = [other.id];

    expect((await api.get(path)).body).toMatchObject({ tickets: [{ fields: [{ id: 'labels' }] }] });
    expect(await owner.pipelines.publicFields({ id })).toEqual([
      { id: 'labels', label: 'Labels', type: 'multiSelect' },
    ]);

    const outsider = clientAs('org-tp-guarded', [PERMISSIONS.channelView], 'outsider');

    await expect(outsider.pipelines.publicFields({ id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('pages newest first and refuses a page it has not given', async () => {
    const { owner, id, path } = await publicPipeline('org-tp-pages');

    for (const name of ['First', 'Second', 'Third'])
      await owner.tickets.create({ pipelineId: id, name });

    const first = await api.get(`${path}?limit=2`);

    expect(namesOf(first.body)).toEqual(['Third', 'Second']);
    expect(first.body).toMatchObject({ totalCount: 3 });

    const { nextCursor } = Page.parse(first.body);
    const next = await api.get(`${path}?limit=2&cursor=${nextCursor}`);

    expect(namesOf(next.body)).toEqual(['First']);
    expect(next.body).toMatchObject({ nextCursor: null });
    expect((await api.get(`${path}?cursor=made-up`)).status).toBe(400);
    expect((await api.get(`${path}?limit=100`)).status).toBe(200);
    expect((await api.get(`${path}?limit=101`)).status).toBe(400);
  });

  it('narrows the list to the stages an app asks for, counted and paged', async () => {
    const { owner, id, path } = await publicPipeline('org-tp-stages');
    const statuses = await owner.pipelines.statuses.list({ pipelineId: id });
    const closed = statuses.find((status) => status.type === 5)?.id;

    for (const name of ['First', 'Second']) await owner.tickets.create({ pipelineId: id, name });

    await owner.tickets.create({ pipelineId: id, name: 'Done', statusId: closed });

    const open = await api.get(`${path}?statusType=1&statusType=2&limit=1`);

    expect(namesOf(open.body)).toEqual(['Second']);
    expect(open.body).toMatchObject({ totalCount: 2 });

    const { nextCursor } = Page.parse(open.body);
    const next = await api.get(`${path}?statusType=1&statusType=2&cursor=${nextCursor}`);

    expect(namesOf(next.body)).toEqual(['First']);
    expect(namesOf((await api.get(`${path}?statusType=5`)).body)).toEqual(['Done']);
    expect((await api.get(`${path}?statusType=7`)).status).toBe(400);
    expect((await api.get(`${path}?statusType=`)).status).toBe(400);
  });

  it('narrows the list by the fields shown, by the choices people read', async () => {
    const { owner, id, path } = await publicPipeline('org-tp-narrowed');

    const filed = (name: string, propertiesData: Record<string, string | number | string[]>) =>
      owner.tickets.create({ pipelineId: id, name, propertiesData });

    coreTicketFields.seatsPipelineIds = [id];
    await owner.pipelines.update({ id, publicFieldIds: ['size', 'seats', 'labels'] });
    await filed('Small', { size: 'S', seats: 4, labels: ['vip', 'M'] });
    await filed('Medium', { size: 'M', seats: 2 });
    await filed('Plain', {});

    const named = async (query: string) => namesOf((await api.get(`${path}?${query}`)).body);

    expect(await named('field.size=Small')).toEqual(['Small']);
    // Any of one field's values, and all of the fields.
    expect(await named('field.size=Small&field.size=Medium')).toEqual(['Medium', 'Small']);
    expect(await named('field.size=Small&field.size=Medium&field.seats=2')).toEqual(['Medium']);
    expect(await named('field.labels=VIP')).toEqual(['Small']);
    expect(await named('field.size=Small&statusType=5')).toEqual([]);
    expect(await named('field.size=Huge')).toEqual([]);
    expect(await named(`field.size=${encodeURIComponent("' or true --")}`)).toEqual([]);
  });

  it("refuses to narrow by a field it doesn't show, which would give its values away", async () => {
    const { owner, id, path } = await publicPipeline('org-tp-oracle');

    await owner.pipelines.update({ id, publicFieldIds: ['size', 'labels'] });
    await owner.tickets.create({ pipelineId: id, name: 'Light', propertiesData: { size: 'S' } });
    coreTicketFields.guarded = ['size'];

    expect((await api.get(`${path}?field.labels=VIP`)).status).toBe(200);
    expect((await api.get(`${path}?field.size=Small`)).status).toBe(400);
    expect((await api.get(`${path}?field.customerId=customer-ann`)).status).toBe(400);
  });

  it('shows no pipeline that is off, private or in another organisation', async () => {
    const { owner, channel, id, path } = await publicPipeline('org-tp-off');
    const other = await publicPipeline('org-tp-other');
    const ticket = await owner.tickets.create({ pipelineId: id, name: 'Mine' });
    const whistle = await owner.pipelines.create({ channelId: channel.id, name: 'Whistle' });
    const report = await owner.tickets.create({ pipelineId: whistle.id, name: 'Secret' });

    // Off until an admin turns it on, and a public pipeline doesn't open its neighbour's ticket.
    expect((await api.get(path.replace(id, whistle.id))).status).toBe(404);
    expect((await api.get(`${path}/${report.id}`)).status).toBe(404);
    // Another organisation's key doesn't open it.
    expect((await api.get(other.path.replace(other.id, id))).status).toBe(404);
    expect((await api.get(path.replace(/public\/[^/]+/, 'public/made-up'))).status).toBe(404);

    await owner.pipelines.update({ id, visibility: 'private' });
    expect((await api.get(path)).status).toBe(404);

    await owner.pipelines.update({ id, visibility: 'public', publicTickets: false });
    expect((await api.get(`${path}/${ticket.id}`)).status).toBe(404);
  });

  it('stays off when a pipeline that was made private opens to its channel again', async () => {
    const { owner, id, path } = await publicPipeline('org-tp-reopened');

    await owner.tickets.create({ pipelineId: id, name: 'Filed while private' });
    await owner.pipelines.update({ id, visibility: 'private' });
    // Nor does it turn on meanwhile, to show once the pipeline opens.
    await owner.pipelines.update({ id, publicTickets: true });

    await expect(owner.pipelines.update({ id, visibility: 'public' })).resolves.toMatchObject({
      publicTickets: false,
    });
    expect((await api.get(path)).status).toBe(404);

    await owner.pipelines.update({ id, publicTickets: true });
    expect((await api.get(path)).status).toBe(200);
  });

  it('leaves out archived tickets and those in a private status', async () => {
    const { owner, id, path } = await publicPipeline('org-tp-hidden');
    const statuses = await owner.pipelines.statuses.list({ pipelineId: id });
    const hidden = statuses.find((status) => status.name === 'Open')?.id ?? '';

    await owner.pipelines.statuses.update({ id: hidden, visibilityType: 'private' });
    await owner.tickets.create({ pipelineId: id, name: 'Shown' });
    const kept = await owner.tickets.create({ pipelineId: id, name: 'Held', statusId: hidden });
    const old = await owner.tickets.create({ pipelineId: id, name: 'Old' });

    await owner.tickets.update({ id: old.id, state: 'archived' });

    const { body } = await api.get(path);

    expect(namesOf(body)).toEqual(['Shown']);
    expect(body).toMatchObject({ totalCount: 1 });
    expect((await api.get(`${path}/${kept.id}`)).status).toBe(404);
  });

  it("lets the channel's admins turn it on, and only its members read the address", async () => {
    const orgId = 'org-tp-rights';
    const { id } = await publicPipeline(orgId);
    const member = clientAs(orgId, [PERMISSIONS.channelView], 'teammate');
    const outsider = clientAs(orgId, [PERMISSIONS.channelView], 'outsider');

    await expect(member.pipelines.publicAddress({ id })).resolves.toHaveProperty('url');
    await expect(member.pipelines.update({ id, publicTickets: false })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(outsider.pipelines.publicAddress({ id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

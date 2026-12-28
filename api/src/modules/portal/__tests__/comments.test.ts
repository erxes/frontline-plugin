import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { withOrg } from '#/db/client.ts';
import { ticketComments } from '#/db/ticketComments.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { applyMerge } from '#/modules/contacts/merges.ts';
import { forgetDeleted } from '#/modules/contacts/deletes.ts';
import { coreCustomerNames, corePortals } from '#/test/coreUnits.ts';
import { clientAs } from '#/test/member.ts';
import { servePortal } from '#/test/portal.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('#/test/coreUnits.ts')).unitsStandIn(await importOriginal()),
);

const { api, cityOf } = servePortal();

beforeEach(() => {
  corePortals.all = [
    { id: 'app', name: 'City app' },
    { id: 'shop', name: 'Shop' },
  ];
  coreCustomerNames.ann = 'Ann';
  coreCustomerNames.bob = 'Bob';
});

afterEach(() => {
  corePortals.attached = [];
});

const Id = z.object({ id: z.string() });

const Said = Id.extend({ createdAt: z.string() });

const Page = z.object({
  comments: z.array(z.object({ body: z.string() })),
  nextCursor: z.string().nullable(),
});

const bodiesOf = (body: unknown) => Page.parse(body).comments.map((comment) => comment.body);

/** `cityOf`, its tickets public and commented on, with a public ticket of Ann's. */
const talkingCity = async (orgId: string) => {
  const city = await cityOf(orgId);
  const { owner, id, as } = city;

  await owner.pipelines.update({
    id,
    publicTickets: true,
    approvePublic: false,
    customerComments: true,
  });

  const ann = await as('ann');
  const bob = await as('bob');
  const ticketId = Id.parse((await ann.file({ pipelineId: id, name: 'Light' })).body).id;
  const { url } = await owner.pipelines.publicAddress({ id });

  return { ...city, ann, bob, ticketId, path: `${new URL(url).pathname}/${ticketId}` };
};

describe('customer comments', () => {
  it("lets a customer comment on another's public ticket, which anyone reads", async () => {
    const { ann, bob, as, ticketId, path, owner } = await talkingCity('org-pc-public');
    const said = await bob.comment(ticketId, '  Ours is out too ');

    const { id, createdAt } = Said.parse(said.body);

    const shown = {
      id,
      createdAt,
      body: 'Ours is out too',
      byTeam: false,
      name: 'Bob',
      isPublic: true,
    };

    expect(said).toEqual({ status: 201, body: { ...shown, mine: true } });

    const listed = (mine: boolean) => ({
      comments: [{ ...shown, mine }],
      nextCursor: null,
      totalCount: 1,
    });

    expect((await bob.get(`/tickets/${ticketId}/comments`)).body).toEqual(listed(true));
    expect((await ann.get(`/tickets/${ticketId}/comments`)).body).toEqual(listed(false));
    expect((await (await as()).get(`/tickets/${ticketId}/comments`)).body).toEqual(listed(false));

    // A website without the portal reads them beside the ticket, with no customer's id.
    expect((await api.get(`${path}/comments`)).body).toEqual({
      comments: [shown],
      nextCursor: null,
      totalCount: 1,
    });
    expect((await api.get(path)).body).toMatchObject({ commentCount: 1 });

    // Its customer reads them on their ticket, and the team sees who wrote it.
    expect((await ann.get(`/me/tickets/${ticketId}`)).body).toMatchObject({
      comments: [{ id, body: 'Ours is out too', byTeam: false, name: 'Bob', isPublic: true }],
    });
    expect(await owner.tickets.comments({ ticketId })).toMatchObject([
      { customerId: 'bob', createdBy: null, isPublic: true, canRemove: true },
    ]);
  });

  it("keeps the team's messages to the customer from everyone else", async () => {
    const { ann, bob, ticketId, path, owner } = await talkingCity('org-pc-private');

    await owner.tickets.addComment({ ticketId, body: 'We called you' });
    await owner.tickets.addComment({ ticketId, body: 'Fixed on Monday', isPublic: true });

    expect(bodiesOf((await ann.get(`/tickets/${ticketId}/comments`)).body)).toEqual([
      'We called you',
      'Fixed on Monday',
    ]);
    expect(bodiesOf((await bob.get(`/tickets/${ticketId}/comments`)).body)).toEqual([
      'Fixed on Monday',
    ]);
    expect((await api.get(`${path}/comments`)).body).toMatchObject({
      comments: [{ body: 'Fixed on Monday', byTeam: true, name: null }],
      totalCount: 1,
    });
    expect((await api.get(path)).body).toMatchObject({ commentCount: 1 });

    // Its own customer's answer tells the pipeline's maker, as nobody holds the ticket yet.
    await bob.comment(ticketId, 'Mine is out too');
    await ann.comment(ticketId, 'Thank you');

    const told = await withOrg('org-pc-private', (tx) =>
      tx.execute(
        sql`select subject_id, notify from core_events where entity_id = ${ticketId} and type = 'frontline.ticket.customer_replied'`,
      ),
    );

    expect(told.rows).toMatchObject([
      {
        subject_id: 'ann',
        notify: { userIds: ['user-org-pc-private'], title: 'The customer replied on Light' },
      },
    ]);
  });

  it('hides the comments with the ticket, and takes none on one a customer may not read', async () => {
    const { ann, bob, ticketId, path, owner } = await talkingCity('org-pc-hidden');

    await bob.comment(ticketId, 'Here too');
    await owner.tickets.update({ id: ticketId, isPublic: false });

    expect((await bob.comment(ticketId, 'Again')).status).toBe(404);
    expect((await bob.get(`/tickets/${ticketId}/comments`)).status).toBe(404);
    expect((await api.get(`${path}/comments`)).status).toBe(404);
    await expect(
      owner.tickets.addComment({ ticketId, body: 'Everyone', isPublic: true }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // Its own customer still writes, to the team alone, even once the ticket shows again.
    expect((await ann.comment(ticketId, 'My number is 99')).body).toMatchObject({
      isPublic: false,
    });
    await owner.tickets.update({ id: ticketId, isPublic: true });
    expect(bodiesOf((await bob.get(`/tickets/${ticketId}/comments`)).body)).toEqual(['Here too']);

    // Another portal's customers read and write nothing here.
    await owner.tickets.update({ id: ticketId, state: 'archived' });
    expect((await bob.comment(ticketId, 'Again')).status).toBe(404);
  });

  it('takes comments from the signed-in customers of its portals, while its admin lets them', async () => {
    const { bob, as, id, ticketId, owner } = await talkingCity('org-pc-refused');

    expect((await (await as()).comment(ticketId, 'Hi')).status).toBe(401);
    expect((await (await as('bob', 'shop')).comment(ticketId, 'Hi')).status).toBe(404);
    expect((await bob.comment(ticketId, '  ')).status).toBe(400);
    expect((await bob.comment('made-up', 'Hi')).status).toBe(404);

    await owner.pipelines.update({ id, customerComments: false });
    expect(await bob.comment(ticketId, 'Hi')).toMatchObject({ status: 403 });
    expect(bodiesOf((await bob.get(`/tickets/${ticketId}/comments`)).body)).toEqual([]);
  });

  it('lets a customer take back their own comment, and the team remove any', async () => {
    const orgId = 'org-pc-remove';
    const { ann, bob, channel, ticketId, owner } = await talkingCity(orgId);
    const said = Id.parse((await bob.comment(ticketId, 'Rude')).body).id;

    expect((await ann.uncomment(said)).status).toBe(404);
    expect((await bob.uncomment(said)).body).toEqual({ id: said });
    expect(bodiesOf((await bob.get(`/tickets/${ticketId}/comments`)).body)).toEqual([]);

    const again = Id.parse((await bob.comment(ticketId, 'Rude again')).body).id;
    const outsider = clientAs(orgId, [PERMISSIONS.channelView], 'outsider');

    await owner.channels.addMembers({ id: channel.id, userIds: ['teammate'] });
    await expect(outsider.tickets.removeComment({ id: again })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await clientAs(orgId, [PERMISSIONS.channelView], 'teammate').tickets.removeComment({
      id: again,
    });
    expect(await owner.tickets.comments({ ticketId })).toEqual([]);
  });

  it('pages through them, oldest first', async () => {
    const { bob, ticketId, path } = await talkingCity('org-pc-pages');

    for (const body of ['One', 'Two', 'Three']) await bob.comment(ticketId, body);

    for (const read of [
      (query: string) => bob.get(`/tickets/${ticketId}/comments?${query}`),
      (query: string) => api.get(`${path}/comments?${query}`),
    ]) {
      const { body } = await read('limit=2');

      expect(body).toMatchObject({ totalCount: 3 });
      expect(bodiesOf(body)).toEqual(['One', 'Two']);
      expect(
        bodiesOf((await read(`limit=2&cursor=${Page.parse(body).nextCursor ?? ''}`)).body),
      ).toEqual(['Three']);
    }
  });

  it('follows a merged customer, and forgets the name of a deleted one', async () => {
    const orgId = 'org-pc-contacts';
    const { bob, ticketId } = await talkingCity(orgId);

    await bob.comment(ticketId, 'Here too');

    const event = (type: string, subjectId: string, payload: { mergedIds?: string[] }) => ({
      id: type,
      type,
      organizationId: orgId,
      createdAt: new Date().toISOString(),
      data: { id: type, source: 'core', type, version: 1, subjectId, payload },
    });

    const Event = z.custom<Parameters<typeof applyMerge>[0]>();

    const row = () =>
      withOrg(orgId, (tx) =>
        tx
          .select({
            customerId: ticketComments.customerId,
            customerName: ticketComments.customerName,
          })
          .from(ticketComments),
      );

    await applyMerge(Event.parse(event('core.customer.merged', 'cal', { mergedIds: ['bob'] })));
    expect(await row()).toEqual([{ customerId: 'cal', customerName: 'Bob' }]);

    await forgetDeleted(Event.parse(event('core.customer.deleted', 'cal', {})));
    expect(await row()).toEqual([{ customerId: 'cal', customerName: null }]);
  });
});

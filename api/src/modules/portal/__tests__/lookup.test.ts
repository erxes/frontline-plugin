import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { corePortals } from '#/test/coreUnits.ts';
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
});

afterEach(() => {
  corePortals.attached = [];
});

const Filed = z.object({ id: z.string(), number: z.string() });
const Found = z.object({ tickets: z.array(z.object({ id: z.string(), mine: z.boolean() })) });

describe('a ticket by its number', () => {
  it('finds one, whoever asks, while it shows publicly', async () => {
    const { owner, id, as } = await cityOf('org-pn-public');

    await owner.pipelines.update({
      id,
      numberConfig: 'CH-',
      numberSize: 4,
      publicTickets: true,
      publicFieldIds: ['size'],
    });

    const ann = await as('ann');

    const filed = Filed.parse(
      (
        await ann.file({
          pipelineId: id,
          name: 'Light',
          propertiesData: { size: 'S', labels: ['vip'] },
        })
      ).body,
    );

    expect(filed.number).toBe('CH-0000');

    const find = async (who: Awaited<ReturnType<typeof as>>, number = filed.number) => {
      const { status, body } = await who.get(`/tickets?number=${encodeURIComponent(number)}`);

      expect(status).toBe(200);

      return Found.parse(body).tickets;
    };

    const visitor = await as();
    const bob = await as('bob');

    // Waiting for the team, only its customer finds it.
    expect(await find(ann)).toEqual([{ id: filed.id, mine: true }]);
    expect(await find(bob)).toEqual([]);
    expect(await find(visitor)).toEqual([]);

    await owner.tickets.update({ id: filed.id, isPublic: true });
    await owner.tickets.addComment({ ticketId: filed.id, body: 'We called you' });

    expect(await find(visitor)).toEqual([{ id: filed.id, mine: false }]);
    expect(await find(bob, ' #ch-0000 ')).toEqual([{ id: filed.id, mine: false }]);
    expect(await find(bob, 'CH-000')).toEqual([]);

    // Anyone else reads what the public list shows of it; its customer reads all of it.
    expect((await bob.get('/tickets?number=CH-0000')).body).toMatchObject({
      tickets: [{ name: 'Light', fields: [{ id: 'size', value: 'Small' }], comments: [] }],
    });
    expect((await ann.get('/tickets?number=CH-0000')).body).toMatchObject({
      tickets: [
        {
          fields: [{ id: 'size' }, { id: 'labels' }],
          comments: [{ body: 'We called you' }],
        },
      ],
    });

    // The pipeline's public address finds it too.
    const { url } = await owner.pipelines.publicAddress({ id });
    const publicly = async (number: string) => api.get(`${new URL(url).pathname}?number=${number}`);

    expect((await publicly('ch-0000')).body).toMatchObject({ tickets: [{ id: filed.id }] });
    expect((await publicly('CH-9999')).body).toMatchObject({ tickets: [], totalCount: 0 });

    // One the team filed, for no customer, isn't anyone's own.
    const { id: own, number } = await owner.tickets.create({ pipelineId: id, name: 'Bench' });

    expect(await find(ann, number ?? '')).toEqual([{ id: own, mine: false }]);

    // Another portal finds nothing here, and a number is needed.
    expect(await find(await as('ann', 'shop'))).toEqual([]);
    expect((await ann.get('/tickets')).status).toBe(400);
  });

  it('never gives away a ticket of a private pipeline or status', async () => {
    const { owner, id, as } = await cityOf('org-pn-private');

    await owner.pipelines.update({
      id,
      numberConfig: 'W-',
      numberSize: 3,
      publicTickets: true,
      approvePublic: false,
    });

    const ann = await as('ann');
    const bob = await as('bob');

    await ann.file({ pipelineId: id, name: 'Secret' });

    const find = async () =>
      Found.parse((await bob.get('/tickets?number=W-000')).body).tickets.length;

    expect(await find()).toBe(1);
    await owner.pipelines.update({ id, visibility: 'private' });
    expect(await find()).toBe(0);
  });
});

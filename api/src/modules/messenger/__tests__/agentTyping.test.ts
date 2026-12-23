import { expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { pool } from '#/db/client.ts';
import { answeredBy } from '#/test/agents.ts';
import { coreEvent, setUp, write } from './visitors.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const Notice = z.object({ orgId: z.string(), id: z.string(), event: z.string() });

it('a visitor sees the agent typing until it answers', { timeout: 20_000 }, async () => {
  const orgId = 'org-id-typing';
  const { owner, id: integrationId, token } = await setUp(orgId);
  const instance = await answeredBy(owner, integrationId);
  const heard: z.infer<typeof Notice>[] = [];
  const listener = await pool.connect();

  listener.on('notification', ({ payload }) => {
    const notice = Notice.parse(JSON.parse(payload ?? '{}'));

    if (notice.orgId === orgId) heard.push(notice);
  });
  await listener.query('LISTEN frontline_visitors');

  const typing = () => heard.filter(({ event }) => event === 'typing').map(({ id }) => id);

  const id = await write(token, 'Do you ship?');

  await vi.waitFor(() => expect(typing()).toEqual([id]));
  await vi.waitFor(() => expect(typing()).toEqual([id, id]), { timeout: 3900 });

  await coreEvent(orgId, 'core.plugin_agent.finished', {
    plugin: 'frontline',
    key: 'customer',
    instance,
    conversation: id,
    answer: 'We do.',
    blocks: [],
  });
  await vi.waitFor(() => expect(heard.at(-1)).toMatchObject({ id, event: 'changed' }));

  heard.length = 0;
  await new Promise((done) => {
    setTimeout(done, 3500);
  });
  expect(typing()).toEqual([]);

  listener.removeAllListeners('notification');
  await listener.query('UNLISTEN frontline_visitors');
  listener.release();
});

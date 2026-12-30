import { expect, it, vi } from 'vite-plus/test';
import { JOBS } from '#/core.ts';
import { conversationWith, fakeProviders, graphApi, runJob, runQueued, serve } from './fakes.ts';
import { messagingWith, said } from './metaMessaging.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta, deliver } = serve();
const messaging = messagingWith(deliver);

const POST_FILE = 'https://lookaside.fbsbx.com/ig_messaging_cdn/';

it("keeps a shared post's file in core once, with its whole text as the caption", async () => {
  const orgId = 'org-post-long';
  const calls = fakeProviders(graphApi);
  const title = `${'👟 Шинэ бараа ирлээ '.repeat(60)}\n\nЗахиалах уу? Энд бичээрэй`;
  const { owner } = await connectMeta(orgId, 'instagram');

  await messaging('instagram', 'ig-1', [
    said('igsid-1', 'ig-1', 'm_post', {
      attachments: [
        { type: 'ig_post', payload: { title, url: `${POST_FILE}?asset_id=1&signature=ok` } },
      ],
    }),
  ]);
  await runQueued();

  const conversationId = await conversationWith(orgId, 'igsid-1');
  const { messages } = await owner.conversations.messages.list({ conversationId });
  const kept = messages[0]?.attachments[0];

  expect(kept).toMatchObject({ caption: title, type: 'image/jpeg', size: 4 });
  expect(kept?.url).toMatch(/^\/core\/v1\/files\/.+\/download$/);
  expect(kept?.name.length).toBeLessThanOrEqual(255);

  await runJob({ orgId, name: JOBS.check.name, payload: {} });
  await runQueued();
  await runQueued();
  expect(calls.filter(({ url }) => url.href.startsWith(POST_FILE))).toHaveLength(1);
});

import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { JOBS } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import { fakeProviders, graphApi, type ProviderCall, runJob, runQueued, serve } from './fakes.ts';
import { commentsThrough, metaRefusal } from './metaComments.ts';
import { asked } from './standIns.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const server = serve();
const { connectMeta: connected } = server;

const QueuedJob = z.object({
  orgId: z.string(),
  name: z.string(),
  payload: z.record(z.string(), z.unknown()),
});

describe('bots', () => {
  const settings = {
    name: 'Shop bot',
    persistentMenu: [
      { id: 'hours', type: 'postback' as const, title: 'Opening hours' },
      { id: 'site', type: 'link' as const, title: 'Our site', url: 'https://shop.example.com' },
    ],
    iceBreakers: [],
    getStartedText: 'Start',
  };

  it('sets the page’s Messenger profile, changes it and clears it', async () => {
    const calls = fakeProviders(graphApi);
    const { owner, account } = await connected('org-bot-a', 'facebook');

    const bot = await owner.integrations.meta.bots.create({ ...settings, accountId: account.id });

    expect(bot).toMatchObject({
      name: 'Shop bot',
      accountName: 'Shop',
      provider: 'facebook',
      status: 'healthy',
    });

    const payload = (itemId?: string) => JSON.stringify({ botId: bot.id, itemId });
    const profileCalls = calls.filter((call) => call.url.pathname.endsWith('me/messenger_profile'));

    expect(profileCalls.map(({ method, body }) => ({ method, body }))).toEqual([
      {
        method: 'POST',
        body: {
          get_started: { payload: payload() },
          persistent_menu: [
            {
              locale: 'default',
              composer_input_disabled: false,
              call_to_actions: [
                { type: 'postback', title: 'Start', payload: payload() },
                { type: 'postback', title: 'Opening hours', payload: payload('hours') },
                {
                  type: 'web_url',
                  title: 'Our site',
                  url: 'https://shop.example.com',
                  webview_height_ratio: 'full',
                },
              ],
            },
          ],
        },
      },
      { method: 'DELETE', body: { fields: ['ice_breakers'] } },
    ]);

    await expect(
      owner.integrations.meta.bots.create({ ...settings, accountId: account.id }),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'This page already has a bot' });

    await expect(
      owner.integrations.meta.bots.update({ ...settings, id: bot.id, getStartedText: 'refused' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Meta refused: Invalid parameter' });
    // Meta's refusal undid the change.
    expect(await owner.integrations.meta.bots.get({ id: bot.id })).toMatchObject({
      getStartedText: 'Start',
    });

    await owner.integrations.meta.bots.update({
      ...settings,
      id: bot.id,
      persistentMenu: [],
      iceBreakers: [{ id: 'q1', question: 'Where are you?' }],
    });

    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      body: { fields: ['persistent_menu'] },
    });
    expect((await clientAs('org-bot-b').integrations.meta.bots.list()).bots).toEqual([]);

    await owner.integrations.meta.bots.remove({ id: bot.id });

    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      body: { fields: ['get_started', 'persistent_menu', 'ice_breakers'] },
    });
    expect((await owner.integrations.meta.bots.list()).bots).toEqual([]);
  });

  it('sets an Instagram account’s menu and ice breakers only', async () => {
    const calls = fakeProviders(graphApi);
    const { owner, account } = await connected('org-bot-c', 'instagram');

    await owner.integrations.meta.bots.create({
      ...settings,
      accountId: account.id,
      iceBreakers: [{ id: 'q1', question: 'Do you ship?' }],
    });

    const [profile] = calls.filter((call) => call.url.pathname.endsWith('me/messenger_profile'));

    expect(profile?.url.searchParams.get('platform')).toBe('instagram');
    expect(Object.keys(z.record(z.string(), z.unknown()).parse(profile?.body))).toEqual([
      'persistent_menu',
      'ice_breakers',
    ]);
  });
});

const reported = async (owner: ReturnType<typeof clientAs>) => {
  const now = Date.now();

  const { topPosts } = await owner.reports.meta({
    from: new Date(now - 86_400_000),
    to: new Date(now + 60_000),
    timeZone: 'Asia/Ulaanbaatar',
  });

  return topPosts;
};

/** Meta's answers for `posts` by id, and for the lists of posts by their cursor, empty unless given. */
const metaPosts =
  (posts: Record<string, () => unknown>, lists: Record<string, unknown> = {}) =>
  (call: ProviderCall) =>
    /\/(published_posts|media)$/.test(call.url.pathname)
      ? (lists[call.url.searchParams.get('after') ?? ''] ?? { data: [] })
      : (posts[call.url.pathname.split('/').at(-1) ?? '']?.() ?? graphApi(call));

const refusePost = (code: number) =>
  fakeProviders(metaPosts({ 'page-1_post-9': () => metaRefusal(code) }));

describe('post counts', () => {
  const counts = {
    id: 'page-1_post-9',
    message: 'New blue jackets are in',
    permalink_url: 'https://www.facebook.com/page-1/posts/9',
    created_time: '2025-11-15T04:00:00+0000',
    comments: { data: [], summary: { order: 'chronological', total_count: 12 } },
    reactions: { data: [], summary: { total_count: 340 } },
    shares: { count: 7 },
  };

  it('reads a commented post’s reactions and shares in a job, and waits out Meta’s rate limit', async () => {
    const { owner } = await commentsThrough(server)('org-counts-a');
    const unread = { content: null, reactions: null, shares: null };

    expect(await reported(owner)).toMatchObject([{ postId: 'page-1_post-9', ...unread }]);

    let limited = true;

    const calls = fakeProviders(
      metaPosts({
        'page-1_post-9': () =>
          limited ? metaRefusal(32, undefined, 'Page request limit reached') : counts,
      }),
    );

    const read = () => calls.filter(({ url }) => url.pathname.endsWith('/page-1_post-9')).length;

    // The daily run queues one job for the page and one for its Instagram account.
    await runJob({ orgId: 'org-counts-a', name: JOBS.metaPosts.name, payload: {} });
    expect(calls).toHaveLength(0);

    const queued = asked.jobs.splice(0).map((job) => QueuedJob.parse(job));
    const run = async () => Promise.all(queued.map((job) => runJob(job)));

    // The job fails, so core tries it again later.
    await expect(run()).rejects.toThrow('Page request limit reached');
    expect(await reported(owner)).toMatchObject([unread]);

    limited = false;
    await run();
    expect(read()).toBe(2);
    expect(calls.at(-1)?.authorization).toBe('Bearer page-token-1');
    expect(await reported(owner)).toMatchObject([
      { content: 'New blue jackets are in', reactions: 340, shares: 7 },
    ]);
    expect((await owner.reports.metaPosts({})).posts).toMatchObject([
      {
        permalink: 'https://www.facebook.com/page-1/posts/9',
        createdAt: new Date('2025-11-15T04:00:00Z'),
        metaComments: 12,
      },
    ]);

    // A retry leaves alone what the last try read.
    await run();
    expect(read()).toBe(2);
  });

  it('lists every post a page published, page by page, whether or not anyone commented', async () => {
    const { owner, integration, conversationId } = await commentsThrough(server)('org-counts-d');
    const yesterday = new Date(Date.now() - 86_400_000);
    const sale = { id: 'page-1_post-10', message: '50% off', created_time: yesterday };
    const old = { id: 'page-1_post-1', message: 'We are open', created_time: '2019-01-01T00:00Z' };
    const next = 'https://next';

    const calls = fakeProviders(
      metaPosts(
        {},
        {
          '': { data: [sale], paging: { cursors: { after: 'b' }, next } },
          b: { data: [counts], paging: { cursors: { after: 'c' }, next } },
          c: { data: [old], paging: { cursors: { after: 'd' }, next } },
        },
      ),
    );

    await owner.reports.refreshMetaPosts({});
    // The first run queues one for each page of posts, until a page holds only old ones.
    await runQueued();
    await runQueued();
    await runQueued();
    expect(asked.jobs).toHaveLength(0);
    // The commented post came with the list, so nothing asks for it again.
    expect(calls.filter(({ url }) => url.pathname.endsWith('/page-1_post-9'))).toHaveLength(0);

    const first = await owner.reports.metaPosts({ limit: 1 });

    expect(first).toMatchObject({
      posts: [{ id: sale.id, createdAt: yesterday, comments: 0, shares: 0, conversationId: null }],
      totalCount: 3,
    });

    const { posts } = await owner.reports.metaPosts({ cursor: first.nextCursor ?? '' });

    expect(posts).toMatchObject([
      { id: counts.id, comments: 2, commenters: 1, reactions: 340, conversationId },
      { id: old.id },
    ]);

    const found = async (path: string, op: string, value: unknown) => {
      const filter = JSON.stringify({ match: 'all', rules: [{ path, op, value }] });

      return (await owner.reports.metaPosts({ filter })).posts.map(({ id }) => id);
    };

    // A search takes % as it is written.
    expect(await found('subject.content', 'contains', '0% OFF')).toEqual([sale.id]);
    expect(await found('subject.id', 'contains', 'post-9')).toEqual([counts.id]);
    expect(await found('subject.createdAt', 'gte', '2025-01-01T00:00:00Z')).toHaveLength(2);
    expect(await found('subject.integrationId', 'in', [integration.id])).toHaveLength(3);
    expect(await found('subject.channelId', 'in', [integration.channelId])).toHaveLength(3);
    expect(await found('subject.channelId', 'in', ['another'])).toEqual([]);

    const outsider = clientAs('org-counts-d', [PERMISSIONS.inboxView], 'outsider');

    expect(await outsider.reports.metaPosts({})).toMatchObject({ posts: [], totalCount: 0 });
  });

  it('reads an Instagram account’s likes, which come without shares, when a member asks', async () => {
    const { owner } = await commentsThrough(server)('org-counts-b', 'instagram');

    fakeProviders(
      metaPosts({
        'media-3': () => ({
          id: 'media-3',
          caption: 'Sale',
          timestamp: '2025-11-15T04:00:00+0000',
          comments_count: 4,
          like_count: 25,
        }),
      }),
    );

    expect(await owner.reports.refreshMetaPosts({})).toEqual({ accounts: 1 });
    await runQueued();
    expect(await reported(owner)).toMatchObject([
      { postId: 'media-3', content: 'Sale', reactions: 25, shares: null },
    ]);

    // A member who sees no channel with a page has none to read.
    await expect(
      clientAs('org-counts-b', [PERMISSIONS.inboxView], 'outsider').reports.refreshMetaPosts({}),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('keeps the other counts when Meta refuses one post, and marks the page when it refuses the token', async () => {
    const { owner, account } = await commentsThrough(server)('org-counts-c');

    const run = () =>
      runJob({
        orgId: 'org-counts-c',
        name: JOBS.metaPosts.name,
        payload: { accountId: account.id, since: new Date().toISOString() },
      });

    const status = async () =>
      (await owner.integrations.accounts.list({})).accounts.find(({ id }) => id === account.id)
        ?.status;

    // 100: the post was deleted.
    refusePost(100);
    await run();
    expect(await status()).toBe('healthy');

    refusePost(190);
    await run();
    expect(await status()).toBe('broken');
  });
});

import { describe, expect, it, vi } from 'vite-plus/test';
import { META_ACTIONS } from '#/core.ts';
import { manifest } from '#/manifest.ts';
import type { MetaProvider } from '#/db/meta.ts';
import { clientAs } from '#/test/member.ts';
import { fakeProviders, graphApi, lastPost, type ProviderCall, serve } from './fakes.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta, act } = serve();

const [A, B, C] = ['a', 'b', 'c'].map((name) => `https://shop.example.com/${name}.jpg`);
const photo = (at: number) => `https://shop.example.com/${at}.jpg`;
const ELEVEN = Array.from({ length: 11 }, (_, at) => photo(at));

/** What was published or uploaded on the page, oldest first. */
const written = (calls: ProviderCall[]) =>
  calls
    .filter(({ method, url }) => method === 'POST' && /\/page-1\/(feed|photos)$/.test(url.pathname))
    .map(({ url, body }) => ({ edge: url.pathname.split('/').at(-1), body }));

const feeds = (calls: ProviderCall[]) => written(calls).filter(({ edge }) => edge === 'feed');

/** The one post that shows photos `a`, `b` and `c`, and the uploads before it. */
const ALBUM = [
  ...[A, B, C].map((url) => ({ edge: 'photos', body: { url, published: false } })),
  {
    edge: 'feed',
    body: {
      message: 'New in',
      attached_media: ['a', 'b', 'c'].map((name) => ({ media_fbid: `photo-${name}` })),
    },
  },
];

/** `orgId`'s connected page or account, and what Meta is asked, answered by `answer`. */
const pageOf = async (
  orgId: string,
  answer: (call: ProviderCall) => unknown = graphApi,
  provider: MetaProvider = 'facebook',
) => {
  const calls = fakeProviders(answer);
  const { owner, account } = await connectMeta(orgId, provider);

  return { calls, accountId: account.id, posts: owner.integrations.meta.posts };
};

describe('posts on a Facebook page', () => {
  it('lists the page’s posts with every photo', async () => {
    const { calls, accountId, posts } = await pageOf('org-posts-list');

    expect(await posts.list({ accountId })).toMatchObject({
      posts: [
        {
          id: 'page-1_post-9',
          content: 'New blue jackets are in',
          imageUrl: 'https://cdn.example.com/jacket.jpg',
          imageUrls: ['https://cdn.example.com/jacket.jpg'],
        },
        {
          id: 'page-1_post-8',
          imageUrl: 'https://cdn.example.com/front.jpg',
          imageUrls: ['front', 'back', 'sleeve'].map(
            (side) => `https://cdn.example.com/${side}.jpg`,
          ),
        },
      ],
      next: 'cursor-2',
    });
    expect(calls.at(-1)?.url.searchParams.get('fields')).toContain('subattachments{data{media');
  });

  it('publishes text, and text with a link', async () => {
    const { calls, accountId, posts } = await pageOf('org-posts-text');
    const link = 'https://shop.example.com/hours';

    expect(await posts.create({ accountId, message: 'Open on Sunday' })).toEqual({
      id: 'page-1_post-new',
    });
    await posts.create({ accountId, message: 'Open on Sunday', link });
    expect(lastPost(calls)?.authorization).toBe('Bearer page-token-1');
    expect(written(calls)).toEqual([
      { edge: 'feed', body: { message: 'Open on Sunday' } },
      { edge: 'feed', body: { message: 'Open on Sunday', link } },
    ]);
  });

  it('publishes one photo with its caption', async () => {
    const { calls, accountId, posts } = await pageOf('org-posts-photo');
    const asked = { accountId, message: 'New in' };

    expect(await posts.create({ ...asked, imageUrl: photo(1) })).toEqual({ id: 'page-1_post-new' });
    await posts.create({ ...asked, imageUrls: [photo(1)] });
    await posts.create({ ...asked, imageUrl: photo(1), imageUrls: [photo(1), photo(1)] });

    const once = { edge: 'photos', body: { url: photo(1), caption: 'New in' } };

    expect(written(calls)).toEqual([once, once, once]);
  });

  it('publishes several photos as one post, each once and in order', async () => {
    // The first photo is the last to finish uploading.
    const { calls, accountId, posts } = await pageOf('org-posts-album', async (call) => {
      if (JSON.stringify(call.body).includes(`${A}`))
        await new Promise((resolve) => {
          setTimeout(resolve, 50);
        });

      return graphApi(call);
    });

    expect(
      await posts.create({ accountId, message: 'New in', imageUrls: [`${A}`, `${B}`, `${C}`] }),
    ).toEqual({ id: 'page-1_post-new' });
    expect(written(calls)).toEqual(ALBUM);

    await posts.create({
      accountId,
      message: 'New in',
      imageUrl: A,
      imageUrls: [`${B}`, `${A}`, `${C}`, `${B}`],
    });
    expect(written(calls).slice(ALBUM.length)).toEqual(ALBUM);
  });

  it('refuses over 10 photos, a link with photos and an Instagram account', async () => {
    const { calls, accountId, posts } = await pageOf('org-posts-refused');
    const refused = { code: 'BAD_REQUEST' };
    const asked = { accountId, message: 'New in' };

    await expect(posts.create({ ...asked, imageUrls: ELEVEN })).rejects.toMatchObject(refused);
    await expect(
      posts.create({ ...asked, imageUrl: photo(0), imageUrls: ELEVEN.slice(1) }),
    ).rejects.toMatchObject({ ...refused, message: 'A post takes 10 photos at most' });
    await expect(
      posts.create({ ...asked, link: 'https://shop.example.com', imageUrls: [photo(1)] }),
    ).rejects.toMatchObject(refused);
    expect(written(calls)).toEqual([]);

    const instagram = await pageOf('org-posts-ig', graphApi, 'instagram');

    await expect(
      instagram.posts.create({ accountId: instagram.accountId, message: 'New in' }),
    ).rejects.toMatchObject(refused);
  });

  it('answers Meta’s refusal, and publishes nothing when a photo is refused', async () => {
    const { calls, accountId, posts } = await pageOf('org-posts-meta');
    const refusal = { code: 'BAD_REQUEST', message: 'Meta refused: Invalid parameter' };

    await expect(posts.create({ accountId, message: 'refused' })).rejects.toMatchObject(refusal);

    const imageUrls = [photo(1), 'https://shop.example.com/refused.jpg'];
    const before = feeds(calls).length;

    await expect(posts.create({ accountId, message: 'New in', imageUrls })).rejects.toMatchObject(
      refusal,
    );
    expect(feeds(calls)).toHaveLength(before);
  });
});

describe('the step that publishes a Facebook post', () => {
  const { type } = META_ACTIONS.facebook.publishPost;
  /** What core sends for a schedule: a run about no customer. */
  const context = { event: null, subject: null };

  const publish = (orgId: string, input: Record<string, unknown>, run = 'run-1') =>
    act(type, { input: { message: 'New in', ...input }, context }, { orgId, run });

  it('is offered to every trigger, with or without a customer', () => {
    const action = manifest.actions?.find((offered) => offered.type === type);

    expect(action).toMatchObject({ label: 'Publish a Facebook post' });
    expect(action).not.toHaveProperty('subject');
  });

  it('publishes on the one connected page from a list, JSON or lines', async () => {
    const orgId = 'org-step-album';
    const { calls, accountId } = await pageOf(orgId);
    const list = [A, B, C];

    const inputs = [
      { imageUrls: list },
      { imageUrls: JSON.stringify(list) },
      { imageUrls: `${list.join('\r\n')}\n`, accountId: '', link: '' },
      { imageUrl: A, imageUrls: [B, C], accountId },
    ];

    for (const [at, input] of inputs.entries()) {
      const before = written(calls).length;

      expect(await publish(orgId, input, `run-${at}`)).toEqual({
        status: 200,
        body: { id: 'page-1_post-new' },
      });
      expect(written(calls).slice(before)).toEqual(ALBUM);
    }

    await publish(orgId, { imageUrls: '', link: 'https://shop.example.com' }, 'run-link');
    expect(written(calls).at(-1)).toEqual({
      edge: 'feed',
      body: { message: 'New in', link: 'https://shop.example.com' },
    });
    expect((await publish(orgId, { imageUrls: 'not a link' }, 'run-bad')).status).toBe(400);
    expect((await publish(orgId, { imageUrls: ELEVEN }, 'run-many')).status).toBe(400);
  });

  it('asks for the page when none or several are connected', async () => {
    const orgId = 'org-step-pages';

    expect(await publish(orgId, {})).toEqual({
      status: 422,
      body: { message: 'No Facebook page is connected' },
    });

    const { calls, accountId } = await pageOf(orgId, (call) => {
      if (call.url.pathname.endsWith('/me/accounts'))
        return {
          data: ['page-1', 'page-2'].map((id) => ({ id, name: id, access_token: `${id}-token` })),
        };

      if (call.url.pathname.endsWith('/page-2/subscribed_apps') && call.method === 'GET')
        return { data: [] };

      return graphApi(call);
    });

    await clientAs(orgId).integrations.meta.connect({
      connectionId: 'fb-conn',
      pageIds: ['page-2'],
    });

    expect(await publish(orgId, {})).toMatchObject({ status: 422 });
    expect(written(calls)).toEqual([]);
    expect(await publish(orgId, { accountId })).toMatchObject({ status: 200 });
    expect(written(calls)).toHaveLength(1);
  });

  it('publishes once when core retries the step', async () => {
    const orgId = 'org-step-retry';
    const { calls } = await pageOf(orgId);
    const first = await publish(orgId, { imageUrls: [A, B] });

    expect(first).toMatchObject({ status: 200 });
    expect(await publish(orgId, { imageUrls: [A, B] })).toEqual(first);
    expect(feeds(calls)).toHaveLength(1);
  });

  it('tries again after Meta’s refusal, never after a lost answer', async () => {
    const orgId = 'org-step-lost';
    const answers = [400, 502, 200];

    const { calls } = await pageOf(orgId, (call) => {
      if (!call.url.pathname.endsWith('/page-1/feed')) return graphApi(call);

      const status = answers.shift() ?? 200;

      return status === 200
        ? graphApi(call)
        : Response.json({ error: { message: 'Try later' } }, { status });
    });

    expect(await publish(orgId, {})).toEqual({
      status: 400,
      body: { message: 'Meta refused: Try later' },
    });
    // Refused before, so this goes to Meta again; its 502 may hide a published post.
    expect((await publish(orgId, {})).status).toBe(400);
    expect(await publish(orgId, {})).toMatchObject({
      status: 422,
      body: { message: 'An earlier try may have published this post: check the Facebook page' },
    });
    expect(feeds(calls)).toHaveLength(2);
  });
});

import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { fakeProviders, graphApi, lastPost, type ProviderCall, serve } from './fakes.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta: connected } = serve();

const UnpublishedPhoto = z.object({ url: z.string(), published: z.literal(false) });

const postGraphApi = async (call: ProviderCall) => {
  const path = call.url.pathname.replace('/v23.0/', '');

  if (path === 'page-1/photos') {
    const staged = UnpublishedPhoto.safeParse(call.body);

    if (staged.success) {
      if (staged.data.url.includes('refused'))
        return Response.json({ error: { message: 'Invalid parameter' } }, { status: 400 });

      // Finish the first upload after later ones to prove attached_media keeps input order.
      if (staged.data.url.endsWith('/front.jpg')) await new Promise((done) => setTimeout(done, 15));

      return { id: `photo-${new URL(staged.data.url).pathname.split('/').at(-1)}` };
    }

    return { id: 'page-1_post-new', post_id: 'page-1_post-new' };
  }

  if (path === 'page-1/feed') return { id: 'page-1_post-new' };

  return graphApi(call);
};

describe('facebook page posts', () => {
  it('publishes a single photo via imageUrl or a one-item imageUrls array', async () => {
    const calls = fakeProviders(postGraphApi);
    const { owner, account } = await connected('org-fb-photo-single', 'facebook');

    expect(
      await owner.integrations.meta.posts.create({
        accountId: account.id,
        message: 'One watch',
        imageUrl: 'https://cdn.example.com/front.jpg',
      }),
    ).toEqual({ id: 'page-1_post-new' });
    expect(lastPost(calls)).toMatchObject({
      url: new URL('https://graph.facebook.com/v23.0/page-1/photos'),
      authorization: 'Bearer page-token-1',
      body: { url: 'https://cdn.example.com/front.jpg', caption: 'One watch' },
    });

    const beforeArray = calls.length;

    expect(
      await owner.integrations.meta.posts.create({
        accountId: account.id,
        message: 'One in array',
        imageUrls: ['https://cdn.example.com/side.jpg'],
      }),
    ).toEqual({ id: 'page-1_post-new' });
    expect(calls.slice(beforeArray)).toMatchObject([
      {
        url: new URL('https://graph.facebook.com/v23.0/page-1/photos'),
        body: { url: 'https://cdn.example.com/side.jpg', caption: 'One in array' },
      },
    ]);
  });

  it('publishes multi-photo posts in order and deduplicates combined image fields', async () => {
    const calls = fakeProviders(postGraphApi);
    const { owner, account } = await connected('org-fb-photo-multi', 'facebook');
    const beforeMulti = calls.length;

    expect(
      await owner.integrations.meta.posts.create({
        accountId: account.id,
        message: 'Daytona gallery',
        imageUrls: [
          'https://cdn.example.com/front.jpg',
          'https://cdn.example.com/back.jpg',
          'https://cdn.example.com/wrist.jpg',
        ],
      }),
    ).toEqual({ id: 'page-1_post-new' });

    const multiCalls = calls.slice(beforeMulti);

    expect(multiCalls).toHaveLength(4);
    expect(multiCalls.slice(0, 3)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: new URL('https://graph.facebook.com/v23.0/page-1/photos'),
          body: { url: 'https://cdn.example.com/front.jpg', published: false },
        }),
        expect.objectContaining({
          url: new URL('https://graph.facebook.com/v23.0/page-1/photos'),
          body: { url: 'https://cdn.example.com/back.jpg', published: false },
        }),
        expect.objectContaining({
          url: new URL('https://graph.facebook.com/v23.0/page-1/photos'),
          body: { url: 'https://cdn.example.com/wrist.jpg', published: false },
        }),
      ]),
    );
    expect(multiCalls[3]).toMatchObject({
      url: new URL('https://graph.facebook.com/v23.0/page-1/feed'),
      authorization: 'Bearer page-token-1',
      body: {
        message: 'Daytona gallery',
        attached_media: [
          { media_fbid: 'photo-front.jpg' },
          { media_fbid: 'photo-back.jpg' },
          { media_fbid: 'photo-wrist.jpg' },
        ],
      },
    });

    const beforeDedup = calls.length;

    await owner.integrations.meta.posts.create({
      accountId: account.id,
      message: 'Deduped gallery',
      imageUrl: 'https://cdn.example.com/front.jpg',
      imageUrls: ['https://cdn.example.com/front.jpg', 'https://cdn.example.com/clasp.jpg'],
    });

    const dedupCalls = calls.slice(beforeDedup);

    expect(dedupCalls).toHaveLength(3);
    expect(dedupCalls[2]).toMatchObject({
      url: new URL('https://graph.facebook.com/v23.0/page-1/feed'),
      body: {
        message: 'Deduped gallery',
        attached_media: [{ media_fbid: 'photo-front.jpg' }, { media_fbid: 'photo-clasp.jpg' }],
      },
    });
  });

  it('aborts before publishing to the feed if any photo upload fails', async () => {
    const calls = fakeProviders(postGraphApi);
    const { owner, account } = await connected('org-fb-photo-fail', 'facebook');
    const before = calls.length;

    await expect(
      owner.integrations.meta.posts.create({
        accountId: account.id,
        message: 'Partial failure',
        imageUrls: ['https://cdn.example.com/front.jpg', 'https://cdn.example.com/refused.jpg'],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Meta refused: Invalid parameter' });

    expect(calls.slice(before).some((call) => call.url.pathname.endsWith('/feed'))).toBe(false);
  });

  it('rejects mixing link with photos, more than 10 photos, and non-Facebook accounts', async () => {
    const calls = fakeProviders(postGraphApi);
    const { owner, account } = await connected('org-fb-photo-invalid', 'facebook');
    const ig = await connected('org-ig-post-invalid', 'instagram');
    const before = calls.length;

    await expect(
      owner.integrations.meta.posts.create({
        accountId: account.id,
        message: 'Link and photo',
        link: 'https://shop.example.com/watch',
        imageUrls: ['https://cdn.example.com/front.jpg'],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    await expect(
      owner.integrations.meta.posts.create({
        accountId: account.id,
        message: 'Too many photos',
        imageUrls: Array.from({ length: 11 }, (_, index) => `https://cdn.example.com/${index}.jpg`),
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    await expect(
      owner.integrations.meta.posts.create({
        accountId: account.id,
        message: 'Combined over ten',
        imageUrl: 'https://cdn.example.com/cover.jpg',
        imageUrls: Array.from({ length: 10 }, (_, index) => `https://cdn.example.com/${index}.jpg`),
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    await expect(
      ig.owner.integrations.meta.posts.create({
        accountId: ig.account.id,
        message: 'Instagram attempt',
        imageUrls: ['https://cdn.example.com/front.jpg', 'https://cdn.example.com/back.jpg'],
      }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'Posts are published on Facebook pages',
    });

    expect(calls.slice(before)).toEqual([]);
  });
});

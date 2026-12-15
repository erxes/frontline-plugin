import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import { answeredBy } from '#/test/agents.ts';
import { asked } from './standIns.ts';
import { messagingWith, said } from './metaMessaging.ts';
import {
  conversationWith,
  fakeProviders,
  fixture,
  graphApi,
  serve,
  signedByMeta,
} from './fakes.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta, deliver } = serve();
const messaging = messagingWith(deliver);

it('opens an Instagram thread when a shared reel has a caption longer than an upload name', async () => {
  fakeProviders(graphApi);
  const orgId = 'org-ig-reel';
  const { owner } = await connectMeta(orgId, 'instagram');
  const title = 'Сургалтын мэдээлэл '.repeat(40);
  const url = 'https://www.instagram.com/reel/example/';

  await messaging('instagram', 'ig-1', [
    said('igsid-1', 'ig-1', 'm_reel', {
      attachments: [{ type: 'ig_reel', payload: { title, url } }],
    }),
  ]);
  const conversationId = await conversationWith(orgId, 'igsid-1');
  const { messages } = await owner.conversations.messages.list({ conversationId });

  expect(messages[0]?.attachments).toEqual([{ name: title, type: 'ig_reel', url }]);
});

describe('Meta ad referrals', () => {
  it('uses a Get Started ad id only as context for the next text, without inventing post details', async () => {
    const calls = fakeProviders(graphApi);
    const { owner, integration } = await connectMeta('org-ad-tap', 'facebook');
    const instance = await answeredBy(owner, integration.id);
    const question = said('psid-1', 'page-1', 'm_info', { text: 'Info?' });
    await messaging('page', 'page-1', [
      {
        ...question,
        message: undefined,
        postback: { payload: 'START', referral: { source: 'ADS', ad_id: '555' } },
      },
      question,
    ]);
    expect(
      asked.submitted.filter((item) => item.instance === instance).map((each) => each.text),
    ).toEqual([expect.stringMatching(/555.*\n\nCustomer message:\nInfo\?$/)]);
    expect(calls.some(({ url }) => url.pathname.includes('555'))).toBe(false);
  });

  it('gets the boosted post once without changing the customer message in the inbox', async () => {
    const calls = fakeProviders(graphApi);
    const { owner, integration } = await connectMeta('org-ad-direct', 'facebook');
    const instance = await answeredBy(owner, integration.id);

    const event = said('psid-1', 'page-1', 'm_ad', {
      text: 'Мэдээлэл',
      referral: {
        source: 'ADS',
        ad_id: '42',
        ads_context_data: { ad_title: 'Өвлийн хүрэм', post_id: 'post-9', photo_url: 'private-url' },
      },
    });

    await messaging('page', 'page-1', [event]);
    await messaging('page', 'page-1', [
      event,
      said('psid-1', 'page-1', 'm_next', { text: 'Next' }),
    ]);
    const id = await conversationWith('org-ad-direct', 'psid-1');

    const texts = asked.submitted
      .filter((item) => item.instance === instance && item.conversation === id)
      .map((each) => each.text);

    expect(texts).toEqual([expect.stringContaining('New blue jackets are in'), 'Next']);
    expect(texts[0]).toContain('Өвлийн хүрэм');
    expect(texts[0]).toMatch(/Мэдээлэл$/);
    expect(texts[0]).not.toContain('private-url');
    expect(calls.filter(({ url }) => url.pathname.endsWith('/page-1_post-9'))).toHaveLength(1);
    const { messages } = await owner.conversations.messages.list({ conversationId: id });
    expect(messages.find((message) => message.externalId === 'm_ad')?.content).toBe('Мэдээлэл');
  });

  it('matches separate ad clicks only to the same sender and ignores expired clicks and retries', async () => {
    fakeProviders(graphApi);
    const { owner, integration } = await connectMeta('org-ad-click', 'facebook');
    const instance = await answeredBy(owner, integration.id);
    const first = said('psid-1', 'page-1', 'm_first', { text: 'How much?' });

    const click = {
      ...first,
      message: undefined,
      referral: { source: 'ADS', ad_id: '123', ads_context_data: { ad_title: 'Winter' } },
    };

    await messaging('page', 'page-1', [click]);
    await messaging('page', 'page-1', [
      said('psid-2', 'page-1', 'm_other', { text: 'Hello' }),
      first,
    ]);
    await messaging('page', 'page-1', [
      click,
      said('psid-1', 'page-1', 'm_again', { text: 'Again' }),
    ]);
    await messaging('page', 'page-1', [
      { ...click, timestamp: first.timestamp + 1 },
      {
        ...said('psid-1', 'page-1', 'm_late', { text: 'Late' }),
        timestamp: first.timestamp + 3600000,
      },
    ]);
    const chat1 = await conversationWith('org-ad-click', 'psid-1');
    const chat2 = await conversationWith('org-ad-click', 'psid-2');
    expect(
      asked.submitted
        .filter((item) => item.instance === instance && item.conversation === chat2)
        .map((each) => each.text),
    ).toEqual(['Hello']);
    expect(
      asked.submitted
        .filter((item) => item.instance === instance && item.conversation === chat1)
        .map((each) => each.text),
    ).toEqual([expect.stringContaining('Winter'), 'Again', 'Late']);
  });

  it('falls back to the title on Graph refusal and ignores malformed referrals', async () => {
    fakeProviders((call) =>
      call.url.pathname.endsWith('/page-1_post-9')
        ? Response.json({ error: { message: 'Refused' } }, { status: 403 })
        : graphApi(call),
    );
    const { owner, integration } = await connectMeta('org-ad-refused', 'facebook');
    const instance = await answeredBy(owner, integration.id);
    await messaging('page', 'page-1', [
      said('psid-1', 'page-1', 'm_denied', {
        text: 'Size?',
        referral: {
          source: 'ADS',
          ads_context_data: { post_id: 'page-1_post-9', ad_title: 'Coats' },
        },
      }),
      said('psid-1', 'page-1', 'm_invalid', {
        text: 'Hello',
        referral: { source: 'ADS', ads_context_data: { post_id: '../me' } },
      }),
    ]);
    expect(
      asked.submitted.filter((item) => item.instance === instance).map((each) => each.text),
    ).toEqual([expect.stringMatching(/Coats.*\n\nCustomer message:\nSize\?$/), 'Hello']);
  });
});

const filterOf = (...kinds: string[]) =>
  JSON.stringify({ match: 'all', rules: [{ path: 'subject.kind', op: 'in', value: kinds }] });

describe('Facebook inbox kinds', () => {
  it('separates post comments from Messenger in the list and unread counts', async () => {
    fakeProviders(graphApi);

    const orgId = 'org-fb-kinds';
    const { owner, integration } = await connectMeta(orgId, 'facebook');

    const kinds = async () =>
      (await owner.conversations.counts({})).channels.find(
        (channel) => channel.id === integration.channelId,
      )?.kinds;

    expect(await kinds()).toEqual([
      { kind: 'facebook', unread: 0 },
      { kind: 'facebook-post', unread: 0 },
    ]);

    // One recorded delivery contains comments on a post and a Messenger chat.
    const raw = fixture('meta-feed.json');

    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);
    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);

    const post = await conversationWith(orgId, 'comment:page-1_post-9:asid-7');
    const chat = await conversationWith(orgId, 'psid-2');

    // Each conversation carries its inbox kind, so the UI reads it without parsing the thread.
    expect((await owner.conversations.get({ id: post })).kind).toBe('facebook-post');
    expect((await owner.conversations.get({ id: chat })).kind).toBe('facebook');

    expect(await kinds()).toEqual([
      { kind: 'facebook', unread: 1 },
      { kind: 'facebook-post', unread: 1 },
    ]);
    expect(await owner.conversations.counts({})).toMatchObject({
      unread: 2,
      channels: [expect.objectContaining({ unread: 2 })],
    });

    for (const { kind, id } of [
      { kind: 'facebook', id: chat },
      { kind: 'facebook-post', id: post },
    ]) {
      const listed = await owner.conversations.list({
        channelId: integration.channelId,
        filter: filterOf(kind),
      });

      expect(listed.totalCount).toBe(1);
      expect(listed.conversations.map((row) => row.id)).toEqual([id]);
    }

    expect(
      (await owner.conversations.list({ filter: filterOf('facebook', 'facebook-post') }))
        .totalCount,
    ).toBe(2);

    // Reading a post changes only its count; its thread still appears under Facebook Post.
    await owner.conversations.markRead({ id: post });
    await owner.conversations.setStatus({ ids: [chat], status: 'resolved' });

    expect(await kinds()).toEqual([
      { kind: 'facebook', unread: 0 },
      { kind: 'facebook-post', unread: 0 },
    ]);
    expect(
      (await owner.conversations.list({ filter: filterOf('facebook-post') })).conversations.map(
        (row) => row.id,
      ),
    ).toEqual([post]);
    expect((await owner.conversations.list({ filter: filterOf('facebook') })).totalCount).toBe(0);

    await owner.integrations.update({ id: integration.id, isActive: false });
    expect(await kinds()).toEqual([]);
  });

  it('keeps Facebook kinds scoped to the organisation, channel membership and inbox permission', async () => {
    fakeProviders(graphApi);

    const orgId = 'org-fb-kind-access';
    const { integration } = await connectMeta(orgId, 'facebook');
    const raw = fixture('meta-feed.json');

    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);

    const outsiders = [
      clientAs('org-fb-kinds-other'),
      clientAs(orgId, [PERMISSIONS.inboxView, PERMISSIONS.inboxAll], 'outsider'),
    ];

    for (const outsider of outsiders) {
      expect(await outsider.conversations.counts({})).toMatchObject({ unread: 0, channels: [] });
      expect(
        (
          await outsider.conversations.list({
            channelId: integration.channelId,
            filter: filterOf('facebook-post'),
          })
        ).totalCount,
      ).toBe(0);
    }

    const refused = clientAs(orgId, []);

    await expect(refused.conversations.counts({})).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      refused.conversations.list({ filter: filterOf('facebook-post') }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('uses the same source kinds in reports and the inbox links they open', async () => {
    fakeProviders(graphApi);

    const orgId = 'org-fb-kind-reports';
    const { owner } = await connectMeta(orgId, 'facebook');
    const raw = fixture('meta-feed.json');

    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);

    const post = await owner.conversations.get({
      id: await conversationWith(orgId, 'comment:page-1_post-9:asid-7'),
    });

    const period = {
      from: new Date(post.createdAt.getTime() - 60_000),
      to: new Date(post.createdAt.getTime() + 60_000),
      timeZone: 'Asia/Ulaanbaatar',
    };

    expect(await owner.reports.conversations(period)).toMatchObject({
      started: 2,
      sources: [
        { kind: 'facebook', count: 1 },
        { kind: 'facebook-post', count: 1 },
      ],
    });
    expect(
      await owner.reports.conversations({ ...period, filter: filterOf('facebook-post') }),
    ).toMatchObject({ started: 1, sources: [{ kind: 'facebook-post', count: 1 }] });
  });
});

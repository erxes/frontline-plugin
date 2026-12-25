import { describe, expect, it, vi } from 'vite-plus/test';
import { JOBS } from '#/core.ts';
import { clientAs } from '#/test/member.ts';
import {
  channelFor,
  conversationWith,
  fakeProviders,
  fixture,
  graphApi,
  runJob,
  runQueued,
  serve,
  telegramApi,
  webhookOf,
} from './fakes.ts';
import { messagingWith, said } from './metaMessaging.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta, deliver } = serve();
const messaging = messagingWith(deliver);

/** An event of `psid-1`'s chat, `moment` milliseconds after its first. */
const at = (moment: number, event: Record<string, unknown>) => ({
  ...said('psid-1', 'page-1', 'unused', {}),
  message: undefined,
  timestamp: 1763180000500 + moment,
  ...event,
});

/** What Meta sends when a person opens the ad `ad_id`. */
const opened = (ad_id: string, creative: Record<string, unknown>) => ({
  referral: { source: 'ADS', ad_id, ads_context_data: creative },
});

const adsOnly = JSON.stringify({
  match: 'all',
  rules: [{ path: 'subject.fromAd', op: 'eq', value: true }],
});

describe('the ads a conversation came from', () => {
  it('keeps each ad once with the message it brought, after the clicks expire', async () => {
    const calls = fakeProviders(graphApi);
    const orgId = 'org-ad-kept';
    const { owner } = await connectMeta(orgId, 'facebook');
    const picture = 'https://scontent.xx.fbcdn.net/v/coat.jpg?signature=ok';

    const events = [
      at(0, opened('1', { ad_title: 'Winter coats', post_id: 'post-9', photo_url: picture })),
      said('page-1', 'psid-1', 'm_greeting', { is_echo: true, app_id: 'other', text: 'Hi!' }),
      at(2, { message: { mid: 'm_one', attachments: [] } }),
      at(3, { message: { mid: 'm_two', text: 'Size?' } }),
      at(4, opened('2', { ad_title: 'Boots', photo_url: 'https://example.org/boots.jpg' })),
      at(5, { message: { mid: 'm_three', text: 'And these?' } }),
      { ...said('psid-2', 'page-1', 'm_plain', { text: 'Hello' }) },
    ];

    expect(await messaging('page', 'page-1', events)).toBe(200);
    expect(await messaging('page', 'page-1', events)).toBe(200);
    await runQueued();
    await runJob({ orgId, name: JOBS.check.name, payload: {} });

    const conversationId = await conversationWith(orgId, 'psid-1');
    const { messages } = await owner.conversations.messages.list({ conversationId });
    const idOf = (mid: string) => messages.find(({ externalId }) => externalId === mid)?.id;

    expect(await owner.conversations.ads({ conversationId })).toEqual([
      expect.objectContaining({
        messageId: idOf('m_one'),
        openedAt: new Date(1763180000500),
        adId: '1',
        title: 'Winter coats',
        url: 'https://www.facebook.com/page-1_post-9',
        pictureUrl: '/core/v1/files/file-coat-jpg/download',
      }),
      expect.objectContaining({
        messageId: idOf('m_three'),
        adId: '2',
        title: 'Boots',
        url: null,
        pictureUrl: null,
      }),
    ]);
    expect(messages.filter(({ adOpenedAt }) => adOpenedAt).map(({ adTitle }) => adTitle)).toEqual([
      'Boots',
      'Winter coats',
    ]);
    expect(calls.some(({ url }) => url.hostname === 'example.org')).toBe(false);

    const listed = await owner.conversations.list({ filter: adsOnly });

    expect(listed.conversations).toEqual([
      expect.objectContaining({ id: conversationId, fromAd: true }),
    ]);
    await expect(
      clientAs('org-ad-other').conversations.ads({ conversationId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('keeps an Instagram ad that came in a delivery before the message', async () => {
    fakeProviders(graphApi);
    const orgId = 'org-ad-instagram';
    const { owner } = await connectMeta(orgId, 'instagram');
    const message = said('igsid-1', 'ig-1', 'm_photo', { attachments: [] });

    const referral = { source: 'ADS', ad_id: '7', ads_context_data: { ad_title: 'Bags' } };

    await messaging('instagram', 'ig-1', [{ ...message, message: undefined, referral }]);
    await messaging('instagram', 'ig-1', [
      { ...message, timestamp: message.timestamp + 7_200_000 },
    ]);

    const conversationId = await conversationWith(orgId, 'igsid-1');

    expect(await owner.conversations.ads({ conversationId })).toEqual([
      expect.objectContaining({ adId: '7', title: 'Bags', openedAt: new Date(message.timestamp) }),
    ]);
  });
});

describe('messages arriving at once', () => {
  it('keeps two messages of a new chat in one conversation', async () => {
    const calls = fakeProviders(telegramApi);
    const owner = clientAs('org-arrive-a');
    const account = await owner.integrations.telegram.connect({ token: '777:good-token-abc' });
    const { path, signed } = webhookOf(calls);

    await channelFor('org-arrive-a', 'telegram', account.id);

    const first = fixture('telegram-update.json');

    const second = first
      .replace('918273001', '918273002')
      .replace('"message_id": 41', '"message_id": 44');

    expect(
      await Promise.all([deliver(path, first, signed), deliver(path, second, signed)]),
    ).toEqual([200, 200]);

    const { conversations } = await owner.conversations.list({});

    expect(conversations).toHaveLength(1);

    const { messages } = await owner.conversations.messages.list({
      conversationId: conversations[0]?.id ?? '',
    });

    expect(messages).toHaveLength(2);
  });
});

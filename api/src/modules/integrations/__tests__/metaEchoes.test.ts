import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { MESSAGE_RECEIVED_EVENT } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import {
  conversationWith,
  fakeProviders,
  graphApi,
  type ProviderCall,
  runQueued,
  serve,
} from './fakes.ts';
import { messagingWith, said } from './metaMessaging.ts';
import { asked } from './standIns.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta, deliver } = serve();
const messaging = messagingWith(deliver);

/** Meta Business Suite's inbox, as an echo of a message the team wrote there names it. */
const BUSINESS_SUITE = 263_902_037_430_900;

/** The page's own message to `psid`, as Meta echoes it, sent through `app_id`. */
const echo = (psid: string, mid: string, text: string, appId: number | string) =>
  said('page-1', psid, mid, { is_echo: true, app_id: appId, text });

describe("the page's own messages", () => {
  it('keeps a reply the team wrote in Meta Business Suite as the team’s, once, without sending it again', async () => {
    const calls = fakeProviders(graphApi);
    const { owner } = await connectMeta('org-fb-echo-a', 'facebook');

    await messaging('page', 'page-1', [said('psid-1', 'page-1', 'm_hi', { text: 'Open today?' })]);

    const id = await conversationWith('org-fb-echo-a', 'psid-1');

    expect(await owner.conversations.get({ id })).toMatchObject({ customerRespondedLast: true });

    const sent = calls.length;
    const reply = [echo('psid-1', 'm_suite', 'We open at 10', BUSINESS_SUITE)];

    // Meta may deliver it twice.
    await messaging('page', 'page-1', reply);
    await messaging('page', 'page-1', reply);
    await runQueued();

    const { messages } = await owner.conversations.messages.list({ conversationId: id });

    expect(
      messages.map(({ content, externalId, customerId, userId, deliveryStatus }) => ({
        content,
        externalId,
        customerId: customerId !== null,
        userId,
        deliveryStatus,
      })),
    ).toEqual([
      {
        content: 'We open at 10',
        externalId: 'm_suite',
        customerId: false,
        userId: null,
        deliveryStatus: 'sent',
      },
      {
        content: 'Open today?',
        externalId: 'm_hi',
        customerId: true,
        userId: null,
        deliveryStatus: null,
      },
    ]);
    // It answered the customer, and nothing went back to Meta.
    expect(await owner.conversations.get({ id })).toMatchObject({
      content: 'We open at 10',
      customerRespondedLast: false,
      waitingSince: null,
    });
    expect(calls.slice(sent).filter((call) => call.url.pathname.endsWith('/messages'))).toEqual([]);
  });

  it('leaves out the echo of a reply erxes sent through its own app', async () => {
    fakeProviders(graphApi);
    const { owner } = await connectMeta('org-fb-echo-b', 'facebook');

    await messaging('page', 'page-1', [said('psid-1', 'page-1', 'm_hi', { text: 'Hello' })]);
    await messaging('page', 'page-1', [echo('psid-1', 'm_ours', 'Hi there', 'test-meta-app')]);
    await runQueued();

    const id = await conversationWith('org-fb-echo-b', 'psid-1');
    const { messages } = await owner.conversations.messages.list({ conversationId: id });

    expect(messages.map((message) => message.externalId)).toEqual(['m_hi']);
  });

  it('starts the conversation when the team writes to a customer first', async () => {
    fakeProviders(graphApi);
    const { owner } = await connectMeta('org-fb-echo-c', 'facebook');

    await messaging('page', 'page-1', [
      echo('psid-2', 'm_first', 'Your order is ready', BUSINESS_SUITE),
    ]);
    await runQueued();

    const id = await conversationWith('org-fb-echo-c', 'psid-2');
    const { messages } = await owner.conversations.messages.list({ conversationId: id });

    expect(messages.map(({ content, customerId }) => ({ content, customerId }))).toEqual([
      { content: 'Your order is ready', customerId: null },
    ]);
    expect(await owner.conversations.get({ id })).toMatchObject({ customerRespondedLast: false });
  });

  it('refreshes expired Meta CDN links via Graph API and backfills on reconnect', async () => {
    fakeProviders((call) => {
      if (
        call.url.pathname.endsWith('/m_expired_photo') &&
        call.url.searchParams.get('fields')?.startsWith('attachments')
      )
        return {
          attachments: {
            data: [
              {
                name: 'recovered.jpg',
                image_data: {
                  url: 'https://scontent.xx.fbcdn.net/v/t1/recovered.jpg?signature=ok',
                },
              },
            ],
          },
        };

      return graphApi(call);
    });

    const { owner } = await connectMeta('org-fb-recover', 'facebook');

    await messaging('page', 'page-1', [
      said('psid-1', 'page-1', 'm_expired_photo', {
        attachments: [
          {
            type: 'image',
            payload: {
              url: 'https://scontent.xx.fbcdn.net/v/t1/recovered.jpg?signature=expired',
              title: 'recovered.jpg?signature=expired&oe=00000000',
            },
          },
        ],
      }),
    ]);

    // Simulate a historical imported message whose CDN link was never copied, then reconnect.
    asked.jobs.length = 0;
    await owner.integrations.meta.connect({ connectionId: 'fb-conn', pageIds: ['page-1'] });
    await runQueued();
    await runQueued();

    const id = await conversationWith('org-fb-recover', 'psid-1');
    const { messages } = await owner.conversations.messages.list({ conversationId: id });

    expect(messages[0]?.attachments).toEqual([
      {
        url: '/core/v1/files/file-recovered-jpg/download',
        name: 'recovered.jpg',
        type: 'image/jpeg',
        size: 4,
      },
    ]);
  });
});

/** A moment `days` ago, as Meta writes one. */
const metaTime = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().replace(/\.\d+Z$/, '+0000');

const ASKED = metaTime(3);
const ANSWERED = metaTime(2);

const chat = (id: string, at: string, from: string, to: string, message: string) => ({
  id,
  created_time: at,
  from: { id: from },
  to: { data: [{ id: to }] },
  message,
});

/** Meta's Messenger history of page-1: one chat, whose last two messages its webhook missed. */
const withHistory = (call: ProviderCall) => {
  const path = call.url.pathname.replace('/v23.0/', '');

  if (path === 'page-1/conversations')
    return {
      data:
        call.url.searchParams.get('platform') === 'messenger'
          ? [{ id: 't_1', updated_time: ANSWERED }]
          : [],
    };

  // Newest first, as Meta lists them.
  if (path === 't_1/messages')
    return {
      data: [
        chat('m_answered', ANSWERED, 'page-1', 'psid-1', 'Yes, until 6'),
        chat('m_asked', ASKED, 'psid-1', 'page-1', 'Are you open today?'),
        chat('m_long_ago', metaTime(20), 'psid-1', 'page-1', 'Hello?'),
      ],
    };

  return graphApi(call);
};

describe('a repaired page', () => {
  it('loads the last two weeks of chats its webhook missed, as they happened, and starts nothing', async () => {
    fakeProviders(withHistory);

    const orgId = 'org-fb-history';
    const { owner, account } = await connectMeta(orgId, 'facebook');

    await runQueued();

    const received = () =>
      withOrg(orgId, (tx) =>
        tx.execute(
          sql`select count(*)::int as n from core_events where type = ${MESSAGE_RECEIVED_EVENT.type}`,
        ),
      );

    const before = (await received()).rows;

    // A second repair loads the same history again, and adds nothing.
    await owner.integrations.accounts.repair({ id: account.id });
    await runQueued();
    await owner.integrations.accounts.repair({ id: account.id });
    await runQueued();

    const conversationId = await conversationWith(orgId, 'psid-1');
    const { messages } = await owner.conversations.messages.list({ conversationId });

    // Newest first; the one older than two weeks stays out.
    expect(
      messages.map(({ content, externalId, createdAt, customerId }) => ({
        content,
        externalId,
        at: new Date(createdAt).toISOString(),
        fromCustomer: customerId !== null,
      })),
    ).toEqual([
      {
        content: 'Yes, until 6',
        externalId: 'm_answered',
        at: new Date(ANSWERED).toISOString(),
        fromCustomer: false,
      },
      {
        content: 'Are you open today?',
        externalId: 'm_asked',
        at: new Date(ASKED).toISOString(),
        fromCustomer: true,
      },
    ]);

    const conversation = await owner.conversations.get({ id: conversationId });

    expect(conversation).toMatchObject({ content: 'Yes, until 6', customerRespondedLast: false });
    expect(new Date(conversation.lastMessageAt).toISOString()).toBe(
      new Date(ANSWERED).toISOString(),
    );
    // No automation hears of a message from days ago.
    expect((await received()).rows).toEqual(before);
  });
});

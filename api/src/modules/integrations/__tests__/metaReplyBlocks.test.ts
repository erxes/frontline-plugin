import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { messagingWith, said } from './metaMessaging.ts';
import {
  conversationWith,
  fakeProviders,
  fixture,
  graphApi,
  runQueued,
  serve,
  signedByMeta,
} from './fakes.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta, deliver, act } = serve();

const messaging = messagingWith(deliver);

const Sent = z.object({ message: z.unknown() });

/** What each message the page sent through Meta said, oldest first. */
const sentOf = (calls: ReturnType<typeof fakeProviders>) =>
  calls
    .filter((call) => call.method === 'POST' && call.url.pathname.endsWith('me/messages'))
    .map((call) => Sent.parse(call.body).message);

/** What a reply step's fields hold, as core sends them. */
type StepInput = Record<string, unknown>;

/** A step answering a customer's conversation with `input`. */
const step = (input: StepInput, customerId: string, conversationId: string) => ({
  input,
  context: {
    event: {
      type: 'frontline.facebook.message_received',
      subjectType: 'customer',
      subjectId: customerId,
      entityType: 'frontline.conversation',
      entityId: conversationId,
    },
    subject: { id: customerId },
  },
});

/** The conversation of `orgId` with `thread`, as its owner lists it. */
const opened = async (
  owner: Awaited<ReturnType<typeof connectMeta>>['owner'],
  orgId: string,
  thread: string,
) => {
  const conversationId = await conversationWith(orgId, thread);
  const { conversations } = await owner.conversations.list({});
  const conversation = conversations.find((each) => each.id === conversationId);

  if (!conversation) throw new Error('the delivery opened no conversation');

  return conversation;
};

/** `orgId`'s page with the chat, or the comments, Meta delivered in `delivery`. */
const chatting = async (orgId: string, delivery = 'meta-delivery.json', thread = 'psid-1') => {
  const { owner } = await connectMeta(orgId, 'facebook');
  const raw = fixture(delivery);

  await deliver('/meta', raw, signedByMeta(raw));
  await runQueued();

  return { owner, conversation: await opened(owner, orgId, thread) };
};

describe('Messenger and Instagram replies with buttons and cards', () => {
  it('sends the buttons with the text, the cards as a carousel and the quick replies last', async () => {
    const calls = fakeProviders(graphApi);
    const { owner, conversation } = await chatting('org-fb-cards');

    const input = {
      message: 'Choose a language',
      buttons: { English: 'LANG_EN', Map: 'https://maps.example.com/tegri', Call: 'tel:9529 3331' },
      cards: JSON.stringify([
        {
          title: 'Capsule rooms',
          text: 'Two beds and a desert view',
          imageUrl: 'https://cdn.example.com/capsule.jpg',
          buttons: { Prices: 'ROOM_PRICES' },
        },
        { title: 'Tours', buttons: { Programme: 'https://tegri.example.com/tours' } },
      ]),
      quickReplies: { Rooms: 'ROOMS', Tours: 'TOURS' },
    };

    const done = await act(
      'frontline.facebook.reply',
      step(input, conversation.customerId, conversation.id),
      { orgId: 'org-fb-cards', run: 'run-cards' },
    );

    expect(done).toMatchObject({ status: 200, body: { conversationId: conversation.id } });
    await runQueued();

    expect(sentOf(calls)).toEqual([
      {
        attachment: {
          type: 'template',
          payload: {
            template_type: 'button',
            text: 'Choose a language',
            buttons: [
              { type: 'postback', title: 'English', payload: 'LANG_EN' },
              { type: 'web_url', title: 'Map', url: 'https://maps.example.com/tegri' },
              { type: 'phone_number', title: 'Call', payload: '95293331' },
            ],
          },
        },
      },
      {
        attachment: {
          type: 'template',
          payload: {
            template_type: 'generic',
            elements: [
              {
                title: 'Capsule rooms',
                subtitle: 'Two beds and a desert view',
                image_url: 'https://cdn.example.com/capsule.jpg',
                buttons: [{ type: 'postback', title: 'Prices', payload: 'ROOM_PRICES' }],
              },
              {
                title: 'Tours',
                buttons: [
                  {
                    type: 'web_url',
                    title: 'Programme',
                    url: 'https://tegri.example.com/tours',
                  },
                ],
              },
            ],
          },
        },
        quick_replies: [
          { content_type: 'text', title: 'Rooms', payload: 'ROOMS' },
          { content_type: 'text', title: 'Tours', payload: 'TOURS' },
        ],
      },
    ]);

    // The inbox keeps what the customer was shown.
    const { messages } = await owner.conversations.messages.list({
      conversationId: conversation.id,
    });

    expect(messages[0]?.blocks.map((block) => block.kind)).toEqual([
      'buttons',
      'card',
      'card',
      'quick_replies',
    ]);
  });

  it('refuses a step with nothing to show, or buttons with no text under them', async () => {
    fakeProviders(graphApi);
    const { conversation } = await chatting('org-fb-cards-empty');

    const ask = (input: StepInput, run: string) =>
      act('frontline.facebook.reply', step(input, conversation.customerId, conversation.id), {
        orgId: 'org-fb-cards-empty',
        run,
      });

    expect(await ask({ message: '' }, 'run-a')).toMatchObject({
      status: 400,
      body: { message: 'Write a message, or add a picture or a card' },
    });
    expect(
      await ask(
        { message: '', imageUrl: 'https://cdn.example.com/a.jpg', buttons: { A: 'A' } },
        'run-b',
      ),
    ).toMatchObject({ status: 400, body: { message: 'Buttons go under a message: write one' } });
    expect(
      await ask({ message: 'Hi', buttons: { A: 'A', B: 'B', C: 'C', D: 'D' } }, 'run-c'),
    ).toMatchObject({ status: 400 });
    // Meta would cut these, and the inbox would show what the customer never saw.
    expect(
      await ask({ message: 'Hi', buttons: { 'A very long button title': 'A' } }, 'run-d'),
    ).toMatchObject({ status: 400 });
    expect(await ask({ message: 'x'.repeat(641), buttons: { A: 'A' } }, 'run-e')).toMatchObject({
      status: 400,
      body: { message: 'A message with buttons takes 640 characters at most' },
    });
    // Core sends an empty field as null; a picture alone is enough.
    expect(
      await ask({ message: null, imageUrl: 'https://cdn.example.com/a.jpg' }, 'run-f'),
    ).toMatchObject({ status: 200 });
    await runQueued();
  });

  it('puts a number in the text on Instagram, which has no call button, and keeps it whole', async () => {
    const calls = fakeProviders(graphApi);
    const { owner } = await connectMeta('org-ig-cards', 'instagram');

    await messaging('instagram', 'ig-1', [said('igsid-9', 'ig-1', 'ig_m_hi', { text: 'Hi' })]);
    await runQueued();

    const conversation = await opened(owner, 'org-ig-cards', 'igsid-9');

    const input = {
      message: 'Hello',
      buttons: { 'Call us': 'tel:+976 9529 3331', Menu: 'MENU' },
      cards: [{ title: 'Contact', text: 'x'.repeat(80), buttons: { Call: 'tel:77773331' } }],
    };

    expect(
      await act(
        'frontline.instagram.reply',
        step(input, conversation.customerId, conversation.id),
        {
          orgId: 'org-ig-cards',
          run: 'run-ig',
        },
      ),
    ).toMatchObject({ status: 200 });
    await runQueued();

    expect(sentOf(calls)).toEqual([
      {
        attachment: {
          type: 'template',
          payload: {
            template_type: 'button',
            text: 'Hello\nCall us: +97695293331',
            buttons: [{ type: 'postback', title: 'Menu', payload: 'MENU' }],
          },
        },
      },
      {
        attachment: {
          type: 'template',
          payload: {
            template_type: 'generic',
            elements: [{ title: 'Contact', subtitle: `${'x'.repeat(64)}…\nCall: 77773331` }],
          },
        },
      },
    ]);
  });

  it('sends what Meta refuses as text with every button, picture and choice', async () => {
    // Meta refuses a template that names `refused`; its text has only the buttons' titles.
    const calls = fakeProviders(graphApi);
    const { conversation } = await chatting('org-fb-cards-refused');

    const input = {
      message: 'Pick one',
      buttons: { Rates: 'refused', Call: 'tel:77773331' },
      cards: [
        {
          title: 'Spa',
          imageUrl: 'https://cdn.example.com/spa.jpg',
          buttons: { Book: 'refused' },
        },
      ],
      quickReplies: { Menu: 'MENU' },
    };

    expect(
      await act('frontline.facebook.reply', step(input, conversation.customerId, conversation.id), {
        orgId: 'org-fb-cards-refused',
        run: 'run-refused',
      }),
    ).toMatchObject({ status: 200 });
    await runQueued();

    expect(
      sentOf(calls).filter((message) => z.object({ text: z.string() }).safeParse(message).success),
    ).toEqual([
      { text: 'Pick one\n• Rates\nCall: 77773331' },
      {
        text: 'Spa\nhttps://cdn.example.com/spa.jpg\n• Book',
        quick_replies: [{ content_type: 'text', title: 'Menu', payload: 'MENU' }],
      },
    ]);
  });

  it('answers a comment with the buttons as lines, as a comment takes none', async () => {
    const calls = fakeProviders(graphApi);

    const { conversation } = await chatting(
      'org-fb-cards-comment',
      'meta-feed.json',
      'comment:page-1_post-9:asid-7',
    );

    const input = { message: 'Thanks', buttons: { Map: 'https://maps.example.com/tegri' } };

    expect(
      await act('frontline.facebook.reply', step(input, conversation.customerId, conversation.id), {
        orgId: 'org-fb-cards-comment',
        run: 'run-comment',
      }),
    ).toMatchObject({ status: 200 });
    await runQueued();

    const replied = calls.find(
      (call) => call.method === 'POST' && call.url.pathname.endsWith('/comments'),
    );

    expect(JSON.stringify(replied?.body)).toContain(
      'Thanks\\n\\nMap: https://maps.example.com/tegri',
    );
  });
});

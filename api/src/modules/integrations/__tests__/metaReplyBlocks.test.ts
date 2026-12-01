import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { MessageBlock } from '#/db/blocks.ts';
import { blockMessages, blockText, textMessage } from '../providers/metaBlocks.ts';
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

const Sent = z.object({ message: z.unknown() });

/** What a reply step's fields hold, as core sends them. */
type StepInput = Record<string, unknown>;

/** A step answering `orgId`'s Messenger chat with `input`. */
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

/** `orgId`'s page with the chat Messenger delivered. */
const chatting = async (orgId: string) => {
  const { owner } = await connectMeta(orgId, 'facebook');
  const raw = fixture('meta-delivery.json');

  await deliver('/meta', raw, signedByMeta(raw));
  await runQueued();

  const conversationId = await conversationWith(orgId, 'psid-1');
  const { conversations } = await owner.conversations.list({});
  const conversation = conversations.find((each) => each.id === conversationId);

  if (!conversation) throw new Error('the delivery opened no conversation');

  return { owner, conversation };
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

    const sent = calls
      .filter((call) => call.method === 'POST' && call.url.pathname.endsWith('me/messages'))
      .map((call) => Sent.parse(call.body).message);

    expect(sent).toEqual([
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
  });
});

describe('metaBlocks', () => {
  const blocks = MessageBlock.array().parse([
    {
      kind: 'buttons',
      buttons: [
        { type: 'call', title: 'Call us', phone: '+97695293331' },
        { type: 'reply', title: 'A very long button title', payload: 'LONG' },
      ],
    },
    {
      kind: 'card',
      title: 'Contact',
      text: null,
      imageUrl: null,
      url: null,
      buttons: [{ type: 'call', title: 'Call', phone: '77773331' }],
    },
    { kind: 'quick_replies', replies: [{ title: 'Menu', payload: 'MENU' }] },
  ]);

  it('puts a number in the text on Instagram, which has no call button', () => {
    expect(textMessage('Hello', blocks, 'instagram')?.message).toEqual({
      attachment: {
        type: 'template',
        payload: {
          template_type: 'button',
          text: 'Hello\nCall us: +97695293331',
          buttons: [{ type: 'postback', title: 'A very long button…', payload: 'LONG' }],
        },
      },
    });

    expect(blockMessages(blocks, 'instagram')[0]?.message).toEqual({
      attachment: {
        type: 'template',
        payload: {
          template_type: 'generic',
          elements: [{ title: 'Contact', subtitle: 'Call: 77773331' }],
        },
      },
    });
  });

  it('falls back to text with every button and choice, and plain text to nothing', () => {
    expect(textMessage('Hello', [])).toEqual({ message: { text: 'Hello' } });
    expect(textMessage('Hello', blocks)?.fallback).toBe(
      'Hello\nCall us: +97695293331\n• A very long button title',
    );
    expect(blockText(blocks)).toEqual([
      'Contact\nCall: 77773331',
      'Call us: +97695293331\n• A very long button title',
      '• Menu',
    ]);
  });
});

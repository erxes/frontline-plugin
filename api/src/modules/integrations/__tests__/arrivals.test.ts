import { WebSocketShardEvents } from '@discordjs/ws';
import { describe, expect, it, vi } from 'vite-plus/test';
import { clientAs } from '#/test/member.ts';
import {
  channelFor,
  fakeProviders,
  FILE_BYTES,
  fixture,
  runQueued,
  serve,
  telegramApi,
  webhookOf,
} from './fakes.ts';
import { gateways } from './standIns.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

vi.mock('@discordjs/ws', async (importOriginal) =>
  (await import('./standIns.ts')).discordWsStandIn(await importOriginal()),
);

const { deliver } = serve();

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

/** A customer's direct message on Discord, without what it says. */
const direct = {
  channel_id: 'dm-6',
  type: 0,
  author: { id: 'user-6', username: 'saraa', global_name: 'Saraa Customer' },
  content: '',
  mentions: [],
  attachments: [],
};

const recording = {
  filename: 'voice-message.ogg',
  content_type: 'audio/ogg',
  url: 'https://cdn.discordapp.com/attachments/voice-message.ogg',
};

/** A message the customer forwards, as Discord copies it. */
const forwarded = {
  content: 'Sold out, says <@55>',
  mentions: [{ id: '55', username: 'bat', global_name: 'Bat' }],
  attachments: [],
  sticker_items: [{ id: '12', name: 'Party', format_type: 4 }],
  embeds: [
    {
      type: 'rich',
      title: 'Order 7',
      description: 'Blue shirt',
      fields: [{ name: 'Size', value: 'L' }],
      image: { url: 'attachment://shirt.png' },
      url: 'https://shop.example.com/7',
    },
    // Discord's preview of a link, which the inbox previews itself.
    { type: 'link', title: 'A shop' },
  ],
  timestamp: '2026-01-05T04:00:00.000000+00:00',
};

/**
 * A Discord bot of `orgId` in a channel. `arrives` is a customer's direct message reaching it,
 * given back as the inbox keeps it.
 */
const listeningBot = async (orgId: string) => {
  const calls = fakeProviders(({ url }) =>
    url.hostname === 'discord.com'
      ? { id: `bot-${orgId}`, username: 'help-bot' }
      : new Response(url.pathname === '/stickers/11.json' ? '{}' : FILE_BYTES),
  );

  const owner = clientAs(orgId);
  const token = `${orgId}-token-abcdefghij`;
  const account = await owner.integrations.discord.connect({ token });

  await channelFor(orgId, 'discord', account.id);
  await runQueued();

  const kept = async () => {
    const [conversation] = (await owner.conversations.list({})).conversations;

    return conversation
      ? (await owner.conversations.messages.list({ conversationId: conversation.id })).messages
      : [];
  };

  return {
    calls,
    arrives: async (id: string, message: Record<string, unknown>) => {
      const before = (await kept()).length;

      gateways
        .find((gateway) => gateway.options.token === token)
        ?.emit(
          WebSocketShardEvents.Dispatch,
          { t: 'MESSAGE_CREATE', d: { ...direct, id, ...message } },
          0,
        );

      return vi.waitFor(
        async () => {
          const messages = await kept();

          expect(messages).toHaveLength(before + 1);

          return messages[0];
        },
        { timeout: 4000 },
      );
    },
  };
};

describe('what a Discord message carries', () => {
  it('names who it mentions, and quotes the message it answers', async () => {
    const { arrives } = await listeningBot('org-arrive-names');

    const first = await arrives('m-1', {
      content: '<@55> and <@!56> of <@&57> in <#58> <:party:59> at <t:1767585600:F>',
      mentions: [{ id: '55', username: 'bat', member: { nick: 'Bat from Sales' } }],
    });

    expect(first?.content).toBe(
      '@Bat from Sales and @unknown-user of @role in #channel :party: at 2026-01-05 04:00 UTC',
    );
    expect(
      await arrives('m-2', {
        type: 19,
        message_reference: { type: 0, message_id: 'm-1' },
        content: 'Yes',
      }),
    ).toMatchObject({ content: 'Yes', replyToId: first?.id });
  });

  it('keeps its stickers and its recording as files', async () => {
    const { calls, arrives } = await listeningBot('org-arrive-stickers');

    expect(
      await arrives('m-1', { sticker_items: [{ id: '11', name: 'Wave', format_type: 3 }] }),
    ).toMatchObject({
      content: 'Sticker · Wave',
      attachments: [{ name: 'Wave.json', type: 'video/lottie+json' }],
    });
    expect(calls.map(({ url }) => url.href)).toContain(
      'https://cdn.discordapp.com/stickers/11.json',
    );
    // What Discord sends isn't an animation, so the message says which file is missing.
    expect(
      await arrives('m-3', { sticker_items: [{ id: '13', name: 'Torn', format_type: 3 }] }),
    ).toMatchObject({
      content: 'Sticker · Torn\n\n[Torn.json could not be saved]',
      attachments: [],
    });
    expect(await arrives('m-2', { flags: 8192, attachments: [recording] })).toMatchObject({
      content: 'Voice message',
      attachments: [{ name: 'voice-message.ogg', type: 'audio/ogg' }],
    });
  });

  it('keeps a message it forwards with its files and cards, marked as forwarded', async () => {
    const { arrives } = await listeningBot('org-arrive-forward');

    expect(
      await arrives('m-1', {
        message_reference: { type: 1, message_id: 'm-0' },
        message_snapshots: [{ message: forwarded }],
      }),
    ).toMatchObject({
      content: 'Sold out, says @Bat',
      replyToId: null,
      attachments: [{ name: 'Party.gif', type: 'image/gif' }],
      blocks: [
        { kind: 'forwarded', sentAt: forwarded.timestamp },
        { kind: 'card', title: 'Order 7', text: 'Blue shirt\nSize: L', imageUrl: null },
      ],
    });
  });
});

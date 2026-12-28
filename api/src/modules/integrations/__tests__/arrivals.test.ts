import { describe, expect, it, vi } from 'vite-plus/test';
import { customerFor } from '#/modules/inbox/customers.ts';
import { receive } from '#/modules/inbox/receive.ts';
import { clientAs } from '#/test/member.ts';
import {
  channelFor,
  fakeProviders,
  fixture,
  runQueued,
  serve,
  telegramApi,
  webhookOf,
} from './fakes.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { deliver, act } = serve();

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

describe('an automation on Discord', () => {
  it('posts an embed and link buttons in the Discord channel it names, or to a person', async () => {
    const orgId = 'org-auto-discord';

    const calls = fakeProviders(({ url }) => {
      if (url.pathname.endsWith('/users/@me/channels')) return { id: '300000000000000003' };

      if (url.pathname.includes('/404000000000000004/'))
        return Response.json({ message: 'Unknown Channel' }, { status: 404 });

      return url.pathname.includes('/channels/')
        ? { id: 'post-1', channel_id: '200000000000000002' }
        : { id: 'bot-8', username: 'help-bot' };
    });

    const owner = clientAs(orgId);
    const bot = await owner.integrations.discord.connect({ token: 'post-token-abcdefghijkl' });
    const { id: integrationId } = await channelFor(orgId, 'discord', bot.id);

    const post = (place: { channelId?: string; userId?: string }, run: string) =>
      act(
        'frontline.discord.post_message',
        {
          input: {
            integrationId,
            message: 'New order',
            cards: [{ title: 'Order 12', text: 'Two tents', url: 'https://shop.example/12' }],
            buttons: { Open: 'https://shop.example/12', Claim: 'claim-12' },
            ...place,
          },
          context: {},
        },
        { orgId, run },
      );

    const shown = {
      content: 'New order\n\n• Claim',
      embeds: [{ title: 'Order 12', description: 'Two tents', url: 'https://shop.example/12' }],
      components: [
        {
          type: 1,
          components: [{ type: 2, style: 5, label: 'Open', url: 'https://shop.example/12' }],
        },
      ],
    };

    // The inbox has no conversation there, so the post is Discord's alone.
    expect(await post({ channelId: '200000000000000002' }, 'run-1')).toEqual({
      status: 200,
      body: { messageId: 'post-1', conversationId: null, content: 'New order' },
    });
    expect(calls.at(-1)?.body).toMatchObject({ ...shown, enforce_nonce: true });

    // The person wrote to the bot before, so theirs is a reply in that conversation.
    const { conversationId } = await receive(orgId, {
      integrationId,
      customerId: await customerFor(orgId, {
        source: 'discord',
        externalId: '500000000000000005',
        firstName: 'Bat',
      }),
      externalConversationId: '300000000000000003',
      externalId: 'from-dm',
      content: 'Hi',
    });

    expect(await post({ userId: '500000000000000005' }, 'run-2')).toMatchObject({
      status: 200,
      body: { conversationId },
    });
    await runQueued();
    expect(calls.at(-1)?.url.pathname).toBe('/api/v10/channels/300000000000000003/messages');

    expect((await post({ channelId: '404000000000000004' }, 'run-3')).body).toMatchObject({
      message: 'Discord refused: Unknown Channel',
    });
    expect((await post({}, 'run-4')).status).toBe(400);
  });
});

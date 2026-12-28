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
import { asked } from './standIns.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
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

describe('forwarding a message', () => {
  it("is Discord's own between a bot's threads, and a marked reply anywhere else", async () => {
    const orgId = 'org-arrive-forward';

    const calls = fakeProviders((call) => {
      if (call.url.hostname !== 'discord.com') return telegramApi(call);

      return call.url.pathname.includes('/channels/')
        ? { id: `sent-${calls.length}`, channel_id: 'dm-2' }
        : { id: 'bot-6', username: 'help-bot' };
    });

    const owner = clientAs(orgId);
    const bot = await owner.integrations.discord.connect({ token: 'forward-token-abcdefghij' });
    const other = await owner.integrations.telegram.connect({ token: '777:good-token-abc' });
    const discord = await channelFor(orgId, 'discord', bot.id);
    const telegram = await channelFor(orgId, 'telegram', other.id);

    const wrote = async (source: string, integrationId: string, thread: string) =>
      receive(orgId, {
        integrationId,
        customerId: await customerFor(orgId, { source, externalId: thread, firstName: 'Bat' }),
        externalConversationId: thread,
        externalId: `from-${thread}`,
        content: `Hello from ${thread}`,
      });

    const source = await wrote('discord', discord.id, 'dm-1');
    const near = await wrote('discord', discord.id, 'dm-2');
    const far = await wrote('telegram', telegram.id, '55');

    /** What the providers were sent for the message forwarded to `conversationId`. */
    const forwarded = async (conversationId: string) => {
      const before = calls.length;

      asked.jobs.length = 0;
      await owner.conversations.messages.forward({ id: source.id, conversationId, note: 'See:' });
      await runQueued();

      const { messages } = await owner.conversations.messages.list({ conversationId });

      expect(messages[0]).toMatchObject({
        content: 'See:\n↪ Forwarded\nHello from dm-1',
        deliveryStatus: 'sent',
      });

      return calls.slice(before).map(({ body }) => body);
    };

    expect(await forwarded(near.conversationId)).toEqual([
      { message_reference: { type: 1, channel_id: 'dm-1', message_id: 'from-dm-1' } },
      { content: 'See:' },
    ]);
    expect(await forwarded(far.conversationId)).toMatchObject([
      { text: 'See:\n↪ Forwarded\nHello from dm-1' },
    ]);

    // An internal note never leaves the team.
    const note = await owner.conversations.messages.create({
      conversationId: source.conversationId,
      content: 'He owes us',
      internal: true,
    });

    await expect(
      owner.conversations.messages.forward({ id: note.id, conversationId: near.conversationId }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

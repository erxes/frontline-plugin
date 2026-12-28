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

/** A mention as the composer's editor writes it. */
const mention = (id: string, name: string) =>
  `<span data-inline-content-type="mention" data-_id="${id}" data-full-name="${name}">@${name}</span>`;

describe('mentioning a customer', () => {
  it('lists who wrote in the Discord channel, and tells the one the reply names', async () => {
    const orgId = 'org-arrive-mention';

    const calls = fakeProviders(({ url }) =>
      url.pathname.includes('/channels/')
        ? { id: 'reply-1', channel_id: 'room-1' }
        : { id: 'bot-7', username: 'help-bot' },
    );

    const owner = clientAs(orgId);
    const bot = await owner.integrations.discord.connect({ token: 'mention-token-abcdefghij' });
    const { id: integrationId } = await channelFor(orgId, 'discord', bot.id);

    const wrote = async (userId: string, firstName: string) => {
      const customerId = await customerFor(orgId, {
        source: 'discord',
        externalId: userId,
        firstName,
      });

      const { conversationId } = await receive(orgId, {
        integrationId,
        customerId,
        externalConversationId: 'room-1',
        externalId: `from-${userId}`,
        content: 'Hello',
      });

      return { customerId, conversationId };
    };

    const bat = await wrote('101', 'Bat');
    const saraa = await wrote('102', 'Saraa');
    const { conversationId } = bat;

    expect(await owner.conversations.participants({ id: conversationId })).toEqual({
      participants: [{ customerId: saraa.customerId }, { customerId: bat.customerId }],
    });
    await expect(
      clientAs('org-arrive-other').conversations.participants({ id: conversationId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const reply = await owner.conversations.messages.create({
      conversationId,
      html: `<p>${mention(bat.customerId, 'Bat &amp; Co')} and ${mention('gone', 'Dorj')}, 5 &lt; 6</p>`,
    });

    expect(reply.content).toBe('@Bat & Co and @Dorj, 5 < 6');
    await runQueued();
    expect(calls.at(-1)?.body).toMatchObject({
      payload_json: JSON.stringify({ content: '<@101> and @Dorj, 5 < 6', attachments: [] }),
    });
  });
});

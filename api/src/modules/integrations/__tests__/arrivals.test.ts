import type * as DiscordWs from '@discordjs/ws';
import { WebSocketShardEvents } from '@discordjs/ws';
import { describe, expect, it, vi } from 'vite-plus/test';
import { customerFor } from '#/modules/inbox/customers.ts';
import { receive } from '#/modules/inbox/receive.ts';
import { clientAs } from '#/test/member.ts';
import {
  channelFor,
  conversationWith,
  fakeProviders,
  fixture,
  runQueued,
  serve,
  telegramApi,
  webhookOf,
} from './fakes.ts';

type Gateway = { emit: (event: string, ...args: unknown[]) => boolean };

/** The Discord gateways frontline opened, standing in for Discord's websocket. */
const gateways = vi.hoisted(() => [] as Gateway[]);

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

vi.mock('@discordjs/ws', async (importOriginal) => {
  const { EventEmitter } = await import('node:events');

  class WebSocketManager extends EventEmitter {
    constructor() {
      super();
      gateways.push(this);
    }

    connect = async () => undefined;

    destroy = async () => undefined;
  }

  return { ...(await importOriginal<typeof DiscordWs>()), WebSocketManager };
});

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

/** How long to wait for what a gateway sent to reach the inbox. */
const slow = { timeout: 10_000 };

/** An event of the bot's direct message channel, as Discord sends it. */
const dispatch = (t: string, d: Record<string, unknown>) =>
  gateways[0]?.emit(WebSocketShardEvents.Dispatch, { t, d: { channel_id: 'dm-9', ...d } }, 0);

/** The customer's message there. */
const write = (id: string, content: string) =>
  dispatch('MESSAGE_CREATE', {
    id,
    content,
    type: 0,
    author: { id: 'user-9', username: 'bold' },
    mentions: [],
    attachments: [],
  });

/** A bot whose gateway is open in `orgId`, and a Discord that refuses to delete while `refuse`. */
const discordBot = async (orgId: string) => {
  const discord = { refuse: false };

  const calls = fakeProviders(({ url, method }) => {
    if (method === 'DELETE')
      return discord.refuse
        ? Response.json({ message: 'Missing Permissions' }, { status: 403 })
        : new Response(null, { status: 204 });

    return url.pathname.includes('/channels/')
      ? { id: 'reply-1', channel_id: 'dm-9' }
      : { id: 'bot-9', username: 'help-bot' };
  });

  const owner = clientAs(orgId);
  const account = await owner.integrations.discord.connect({ token: 'gone-token-abcdefghijkl' });

  await channelFor(orgId, 'discord', account.id);
  await runQueued();

  return { discord, calls, inbox: owner.conversations, accountId: account.id };
};

describe('a message deleted at Discord', () => {
  it('goes from the inbox, whoever wrote it and wherever it was deleted', async () => {
    const orgId = 'org-arrive-gone';
    const { discord, calls, inbox, accountId } = await discordBot(orgId);

    write('gone-1', 'My card is 0000');

    const conversationId = await vi.waitFor(() => conversationWith(orgId, 'dm-9'), slow);

    const said = async () =>
      (await inbox.messages.list({ conversationId })).messages
        .map(({ content, deletedAt }) => (deletedAt ? 'deleted' : content))
        .toSorted();

    await vi.waitFor(async () => expect(await said()).toHaveLength(1), slow);

    const { id } = await inbox.messages.create({ conversationId, content: 'Hello' });

    await inbox.messages.pin({ id });
    // Discord doesn't have it yet.
    await expect(inbox.messages.remove({ id })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await runQueued();

    // Discord refuses, so the reply stays.
    discord.refuse = true;
    await expect(inbox.messages.remove({ id })).rejects.toThrow('Missing Permissions');
    expect(await said()).toEqual(['Hello', 'My card is 0000']);

    discord.refuse = false;
    await inbox.messages.remove({ id });
    expect(calls.at(-1)?.method).toBe('DELETE');
    expect(calls.at(-1)?.url.pathname).toBe('/api/v10/channels/dm-9/messages/reply-1');
    expect(await said()).toEqual(['My card is 0000', 'deleted']);
    expect(await inbox.get({ id: conversationId })).toMatchObject({
      content: '',
      lastDeleted: true,
    });
    expect((await inbox.messages.list({ conversationId, pinned: true })).messages).toEqual([]);
    await expect(inbox.messages.update({ id, content: 'Back' })).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    // The customer deletes theirs, and a moderator several at once, some still arriving.
    dispatch('MESSAGE_DELETE', { id: 'gone-1' });
    await vi.waitFor(async () => expect(await said()).toEqual(['deleted', 'deleted']), slow);

    write('gone-2', 'One more');
    write('gone-3', 'And another');
    dispatch('MESSAGE_DELETE_BULK', { ids: ['gone-2', 'gone-3', 'never-seen'] });
    await vi.waitFor(
      async () => expect(await said()).toEqual(['deleted', 'deleted', 'deleted', 'deleted']),
      slow,
    );

    // The bot serves a second channel, whose messages go the same way.
    const sales = await clientAs(orgId).channels.create({ name: 'Sales' });

    const { id: integrationId } = await clientAs(orgId).integrations.create({
      channelId: sales.id,
      kind: 'discord',
      name: 'Sales bot',
      config: { accountId },
    });

    const author = { source: 'discord', externalId: 'user-10', firstName: 'Saraa' };

    const second = await receive(orgId, {
      integrationId,
      customerId: await customerFor(orgId, author),
      externalConversationId: 'room-2',
      externalId: 'gone-4',
      content: 'Not for you',
    });

    dispatch('MESSAGE_DELETE', { id: 'gone-4', channel_id: 'room-2' });
    await vi.waitFor(
      async () =>
        expect(await inbox.get({ id: second.conversationId })).toMatchObject({
          content: '',
          lastDeleted: true,
        }),
      slow,
    );
  });
});

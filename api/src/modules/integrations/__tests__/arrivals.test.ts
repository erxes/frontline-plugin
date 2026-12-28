import { WebSocketShardEvents } from '@discordjs/ws';
import { describe, expect, it, vi } from 'vite-plus/test';
import { JOBS } from '#/core.ts';
import { clientAs } from '#/test/member.ts';
import {
  channelFor,
  fakeProviders,
  fixture,
  type ProviderCall,
  runJob,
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
  (await import('./standIns.ts')).gatewayStandIn(await importOriginal()),
);

const { deliver } = serve();

/** What a gateway sends reaches the inbox behind the test, slower on a busy machine. */
const WAIT = { timeout: 4000 };

const base = {
  type: 0,
  timestamp: '2026-12-01T04:00:00.000Z',
  author: { id: 'user-5', username: 'bold', global_name: 'Bold Customer' },
  mentions: [],
  attachments: [],
};

const openedFor = (token: string) => gateways.filter((gateway) => gateway.options.token === token);

/** What the newest gateway of the bot with `token` hears from Discord. */
const dispatch = (token: string, t: string, d: unknown) =>
  openedFor(token).at(-1)?.emit(WebSocketShardEvents.Dispatch, { t, d }, 0);

/** The organisation's conversations as `room: text, text`, a direct message's under `-`. */
const kept = async (orgId: string) => {
  const owner = clientAs(orgId);
  const { conversations } = await owner.conversations.list({});

  const each = await Promise.all(
    conversations.map(async ({ id, roomName, parentRoomName }) => {
      const { messages } = await owner.conversations.messages.list({ conversationId: id });
      const room = [parentRoomName, roomName].filter(Boolean).join(' > ') || '-';

      // Listed newest first.
      return `${room}: ${messages
        .toReversed()
        .map((message) => message.content)
        .join(', ')}`;
    }),
  );

  return each.toSorted();
};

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

/** Discord's bits for the message content intent and for seeing a channel. */
const MESSAGE_CONTENT = 2 ** 15;
const VIEW = 2 ** 10;

/** Seeing, reading, writing, and writing in threads. */
const READS_AND_WRITES = String(VIEW + 2 ** 11 + 2 ** 16 + 2 ** 38);

const inServer = { guild_id: 'guild-1' };

const ROOMS = [
  { id: 'cat-1', type: 4, name: 'Shop', position: 0 },
  { id: 'general', type: 0, name: 'general', position: 0, parent_id: 'cat-1' },
  { id: 'orders', type: 0, name: 'orders', position: 1, parent_id: 'cat-1' },
  {
    id: 'staff',
    type: 0,
    name: 'staff',
    position: 2,
    permission_overwrites: [{ id: 'guild-1', type: 0, allow: '0', deny: String(VIEW) }],
  },
  { id: 'voice', type: 2, name: 'voice', position: 0 },
];

const THREAD = { id: 'thread-1', type: 11, name: 'refund', parent_id: 'general' };

/**
 * Discord's answers for a bot in one server: `state` is what its owner and the server's people
 * change, the application's flags and each channel's messages, oldest first.
 */
const discordApi =
  (state: { flags: number; written: Record<string, { id: string }[]> }) =>
  ({ url }: ProviderCall) => {
    const path = decodeURIComponent(url.pathname).replace('/api/v10', '');
    const [, kind, id = '', part] = path.split('/');

    if (path === '/users/@me') return { id: 'bot-7', username: 'help-bot' };

    if (path === '/applications/@me') return { id: 'app-7', flags: state.flags };

    if (path === '/users/@me/guilds')
      return [{ id: 'guild-1', name: 'Shop server', permissions: READS_AND_WRITES }];

    if (part === 'messages') {
      const after = Number(url.searchParams.get('after') ?? 0);

      return (state.written[id] ?? []).filter((row) => Number(row.id) > after).toReversed();
    }

    if (part === 'channels') return ROOMS;

    if (part === 'members') return { roles: ['guild-1'] };

    if (part === 'threads') return { threads: [THREAD] };

    if (kind === 'guilds') return { id: 'guild-1', name: 'Shop server' };

    return { ...[...ROOMS, THREAD].find((room) => room.id === id), ...inServer };
  };

/** Discord's id for a message written `ms` from now. */
const idIn = (ms: number) => String(BigInt(Date.now() + ms - 1_420_070_400_000) << 22n);

const wrote = (channel: string, id: string, content: string, more = {}) => ({
  ...base,
  id,
  channel_id: channel,
  content,
  ...more,
});

/** A bot connected in `orgId` with the token `token` and in one channel of the inbox. */
const botIn = async (orgId: string, token: string) => {
  const owner = clientAs(orgId);
  const account = await owner.integrations.discord.connect({ token });
  const integration = await channelFor(orgId, 'discord', account.id);

  await runQueued();

  return { owner, account, integration };
};

const readsContent = (token: string) =>
  ((openedFor(token).at(-1)?.options.intents ?? 0) & MESSAGE_CONTENT) !== 0;

describe('Discord channels picked for the inbox', () => {
  it('lists what the bot may read, and asks for every message only once its owner allows it', async () => {
    const token = 'picks-token-abcdefghijk';
    const state = { flags: 0, written: {} };

    fakeProviders(discordApi(state));

    const { owner, account, integration } = await botIn('org-pick-a', token);
    const job = { orgId: 'org-pick-a', name: JOBS.discordGateway.name, payload: {} };

    expect(await owner.integrations.discord.channels({ accountId: account.id })).toMatchObject({
      messageContent: false,
      servers: [{ id: 'guild-1', name: 'Shop server' }],
      channels: [
        { name: 'staff', categoryName: null, missing: ['ViewChannel'] },
        { name: 'general', categoryName: 'Shop', missing: [] },
        { name: 'orders', categoryName: 'Shop', missing: [] },
      ],
    });

    state.flags = 2 ** 19;
    await runJob(job);
    // Allowed, but nothing is picked.
    expect(readsContent(token)).toBe(false);

    state.flags = 0;
    await owner.integrations.discord.setChannels({
      integrationId: integration.id,
      externalIds: ['general'],
    });
    await runQueued();
    // Picked, but Discord would close the gateway for asking.
    expect(openedFor(token)).toHaveLength(1);
    expect(readsContent(token)).toBe(false);

    state.flags = 2 ** 19;
    await runJob(job);
    expect(openedFor(token)).toHaveLength(2);
    expect(openedFor(token)[0]?.destroyed).toBe(true);
    expect(readsContent(token)).toBe(true);

    // Discord refuses it after all: the bot goes on without, and isn't broken.
    openedFor(token)[1]?.emit(WebSocketShardEvents.Closed, 4014, 0);
    await vi.waitFor(() => expect(openedFor(token)).toHaveLength(3), WAIT);
    expect(readsContent(token)).toBe(false);
    await runJob(job);
    expect(openedFor(token)).toHaveLength(3);
    expect((await owner.integrations.accounts.list({})).accounts).toMatchObject([
      { status: 'healthy' },
    ]);
  });

  it('brings in all of a picked channel and its threads, with what came before and while away', async () => {
    const token = 'reads-token-abcdefghijk';

    const written: Record<string, { id: string }[]> = {
      general: [wrote('general', idIn(-60_000), 'Do you ship abroad?')],
      'thread-1': [wrote('thread-1', idIn(-50_000), 'Money back please')],
      orders: [wrote('orders', idIn(-40_000), 'Not picked')],
    };

    fakeProviders(discordApi({ flags: 2 ** 18, written }));

    const { owner, integration } = await botIn('org-pick-b', token);

    await owner.integrations.discord.setChannels({
      integrationId: integration.id,
      externalIds: ['general'],
    });
    await runQueued();
    dispatch(token, 'READY', {});

    await vi.waitFor(async () => {
      expect(await kept('org-pick-b')).toEqual([
        'general > refund: Money back please',
        'general: Do you ship abroad?',
      ]);
    }, WAIT);

    const live = (channel: string, content: string, more = {}) =>
      dispatch(
        token,
        'MESSAGE_CREATE',
        wrote(channel, idIn(1000), content, { ...inServer, ...more }),
      );

    live('general', 'Hello?');
    live('orders', 'Still not picked');
    live('orders', '<@bot-7> Where is it?', { mentions: [{ id: 'bot-7' }] });

    await vi.waitFor(async () => {
      expect(await kept('org-pick-b')).toEqual([
        'general > refund: Money back please',
        'general: Do you ship abroad?, Hello?',
        'orders: Where is it?',
      ]);
    }, WAIT);

    // While no gateway was open.
    written['thread-1']?.push(wrote('thread-1', idIn(5000), 'Anyone?'));
    written.orders?.push(wrote('orders', idIn(6000), 'Between ourselves'));
    dispatch(token, 'READY', {});
    dispatch(token, 'CHANNEL_UPDATE', { id: 'general', name: 'lobby' });

    await vi.waitFor(async () => {
      expect(await kept('org-pick-b')).toEqual([
        'lobby > refund: Money back please, Anyone?',
        'lobby: Do you ship abroad?, Hello?',
        'orders: Where is it?',
      ]);
    }, WAIT);

    expect(await owner.conversations.rooms()).toEqual([
      { externalId: 'general', name: 'lobby', serverName: 'Shop server' },
      { externalId: 'orders', name: 'orders', serverName: 'Shop server' },
    ]);

    const filter = JSON.stringify({
      match: 'all',
      rules: [{ path: 'subject.roomId', op: 'in', value: ['general'] }],
    });

    // A channel's filter finds its threads too.
    expect((await owner.conversations.list({ filter })).totalCount).toBe(2);
  });

  it('gives each channel to the inbox channel that picked it', async () => {
    const token = 'split-token-abcdefghijk';

    fakeProviders(discordApi({ flags: 2 ** 18, written: {} }));

    const { owner, account, integration } = await botIn('org-pick-c', token);
    const channel = await owner.channels.create({ name: 'Orders' });

    const second = await owner.integrations.create({
      channelId: channel.id,
      kind: 'discord',
      name: 'Orders bot',
      config: { accountId: account.id },
    });

    dispatch(
      token,
      'MESSAGE_CREATE',
      wrote('orders', idIn(0), '<@bot-7> Where is it?', {
        ...inServer,
        mentions: [{ id: 'bot-7' }],
      }),
    );

    const listed = async (channelId: string) =>
      (await owner.conversations.list({ channelId })).conversations.map((row) => row.roomName);

    // Before a pick, every channel the bot is in shows all of its conversations.
    await vi.waitFor(
      async () => expect(await listed(integration.channelId)).toEqual(['orders']),
      WAIT,
    );
    expect(await listed(second.channelId)).toEqual(['orders']);

    const pick = (integrationId: string, externalIds: string[], by = owner) =>
      by.integrations.discord.setChannels({ integrationId, externalIds });

    await pick(second.id, ['orders']);
    expect(await listed(integration.channelId)).toEqual([]);
    expect(await listed(second.channelId)).toEqual(['orders']);

    await expect(pick(integration.id, ['orders'])).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(pick(integration.id, ['gone'])).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(pick(second.id, [], clientAs('org-pick-d'))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    expect(await pick(integration.id, ['general'])).toEqual({
      inChannel: true,
      picks: [
        {
          externalId: 'general',
          name: 'general',
          serverName: 'Shop server',
          integrationId: integration.id,
        },
        {
          externalId: 'orders',
          name: 'orders',
          serverName: 'Shop server',
          integrationId: second.id,
        },
      ],
    });

    // Archived, an integration reads nothing: its picks no longer split the bot, and are free.
    await pick(integration.id, []);
    await owner.integrations.update({ id: second.id, isActive: false });
    expect(await listed(integration.channelId)).toEqual(['orders']);
    expect((await pick(integration.id, ['orders'])).picks).toMatchObject([
      { externalId: 'orders', integrationId: integration.id },
    ]);
  });
});

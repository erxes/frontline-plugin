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

/** A picture in a Discord message, at the address Discord gives it. */
const picture = (name: string) => ({
  filename: name,
  content_type: 'image/png',
  size: FILE_BYTES.length,
  url: `https://cdn.discordapp.com/attachments/${name}`,
});

/** A Discord poll with each answer's votes. */
const poll = (votes: number[], closed = false) => ({
  question: { text: 'Which size fits?' },
  answers: [
    { answer_id: 1, poll_media: { text: 'Small', emoji: { id: null, name: '🐭' } } },
    { answer_id: 2, poll_media: { text: 'Large', emoji: { id: 'e-1', name: 'whale' } } },
  ],
  allow_multiselect: false,
  expiry: '2030-01-01T00:00:00+00:00',
  results: {
    is_finalized: closed,
    answer_counts: votes.map((count, index) => ({ id: index + 1, count })),
  },
});

/** `poll`'s answers as the inbox shows them. */
const answers = (small: number, large: number) => [
  { text: 'Small', emoji: '🐭', votes: small },
  { text: 'Large', emoji: null, votes: large },
];

/**
 * A Discord bot of `orgId` in a channel: `dispatch` is its gateway sending an event of the direct
 * message channel, and `inbox` the organisation's one conversation with its messages, newest first.
 */
const discordBot = async (orgId: string) => {
  const calls = fakeProviders(({ url, method }) => {
    if (url.hostname === 'cdn.discordapp.com') return new Response(FILE_BYTES);

    if (method === 'POST' && url.pathname.endsWith('/dm-6/messages'))
      return { id: 'p-1', channel_id: 'dm-6' };

    return url.pathname.endsWith('/messages/p-1')
      ? { ...direct, id: 'p-1', poll: poll([3, 1]) }
      : { id: `bot-${orgId}`, username: 'help-bot' };
  });

  const owner = clientAs(orgId);
  const token = `${orgId}-token-abcdefghij`;
  const account = await owner.integrations.discord.connect({ token });

  await channelFor(orgId, 'discord', account.id);
  await runQueued();

  return {
    calls,
    owner,
    dispatch: (t: string, d: Record<string, unknown>) =>
      gateways
        .find((gateway) => gateway.options.token === token)
        ?.emit(WebSocketShardEvents.Dispatch, { t, d: { channel_id: 'dm-6', ...d } }, 0),
    inbox: async () => {
      const [conversation] = (await owner.conversations.list({})).conversations;

      const { messages } = conversation
        ? await owner.conversations.messages.list({ conversationId: conversation.id })
        : { messages: [] };

      return { conversation, messages };
    },
  };
};

/** Waits for what a gateway event leads to, which nothing here can await. */
const soon = (check: () => Promise<void>) => vi.waitFor(check, { timeout: 4000 });

describe('a Discord message that changes', () => {
  it('follows its customer’s edit, keeping the files it still has', async () => {
    const { calls, dispatch, inbox } = await discordBot('org-arrive-edit');
    const at = '2026-01-05T04:00:00.000000+00:00';
    const first = { ...direct, id: 'm-1', content: 'Is it blue?' };

    // The edit comes while the files are still being kept: one goes, one stays and one is new.
    dispatch('MESSAGE_CREATE', { ...first, attachments: [picture('a.png'), picture('b.png')] });
    dispatch('MESSAGE_UPDATE', {
      ...first,
      content: 'Is it red?',
      attachments: [picture('b.png'), picture('c.png')],
      edited_timestamp: at,
    });
    // Discord unfolding a link is no edit, and the inbox never had the other message.
    dispatch('MESSAGE_UPDATE', { ...first, edited_timestamp: null });
    dispatch('MESSAGE_UPDATE', { ...first, id: 'm-0', edited_timestamp: at });
    dispatch('MESSAGE_CREATE', { ...direct, id: 'm-2', content: 'Hello?' });

    await soon(async () => {
      expect((await inbox()).messages).toHaveLength(2);
    });

    const { conversation, messages } = await inbox();

    // The list still shows the newest message, not the one edited.
    expect(conversation).toMatchObject({ content: 'Hello?', messageCount: 2 });
    expect(messages).toMatchObject([
      { content: 'Hello?', editedAt: null },
      {
        content: 'Is it red?',
        editedAt: new Date(at),
        attachments: [{ name: 'b.png' }, { name: 'c.png' }],
      },
    ]);
    expect(calls.filter(({ url }) => url.href === picture('b.png').url)).toHaveLength(1);

    dispatch('MESSAGE_UPDATE', { ...direct, id: 'm-2', content: 'Anyone?', edited_timestamp: at });
    await soon(async () => {
      expect((await inbox()).conversation).toMatchObject({ content: 'Anyone?' });
    });
  });

  it('shows each emoji its customer has on it now', async () => {
    const { dispatch, inbox } = await discordBot('org-arrive-react');
    const mine = { message_id: 'm-1', user_id: 'user-6' };
    const thumb = { id: null, name: '👍' };

    const emojis = async () =>
      (await inbox()).messages[0]?.reactions.map(({ emoji }) => emoji).toSorted();

    dispatch('MESSAGE_CREATE', { ...direct, id: 'm-1', content: 'Thanks!' });
    dispatch('MESSAGE_REACTION_ADD', { ...mine, emoji: thumb });
    dispatch('MESSAGE_REACTION_ADD', { ...mine, emoji: { id: 'e-2', name: 'party' } });
    dispatch('MESSAGE_REACTION_REMOVE', { ...mine, emoji: thumb });
    // Someone the inbox doesn't know.
    dispatch('MESSAGE_REACTION_ADD', { ...mine, user_id: 'stranger', emoji: thumb });
    dispatch('MESSAGE_REACTION_ADD', { ...mine, emoji: { id: null, name: '🔥' } });

    await soon(async () => {
      expect(await emojis()).toEqual([':party:', '🔥']);
    });

    // A moderator takes one emoji off, then all.
    dispatch('MESSAGE_REACTION_REMOVE_EMOJI', { message_id: 'm-1', emoji: { name: '🔥' } });
    await soon(async () => {
      expect(await emojis()).toEqual([':party:']);
    });
    dispatch('MESSAGE_REACTION_REMOVE_ALL', { message_id: 'm-1' });
    await soon(async () => {
      expect(await emojis()).toEqual([]);
    });
  });

  it('counts the votes in its poll, until Discord closes it', async () => {
    const { calls, dispatch, inbox } = await discordBot('org-arrive-poll');
    const vote = { user_id: 'user-9', answer_id: 1 };

    // A vote in a poll the inbox never had asks Discord nothing.
    dispatch('MESSAGE_POLL_VOTE_ADD', { ...vote, message_id: 'p-0' });
    dispatch('MESSAGE_CREATE', { ...direct, id: 'p-1', poll: poll([0, 0]) });
    dispatch('MESSAGE_POLL_VOTE_ADD', { ...vote, message_id: 'p-1' });

    await soon(async () => {
      expect((await inbox()).messages).toMatchObject([
        {
          content: 'Which size fits?',
          editedAt: null,
          blocks: [{ kind: 'poll', closed: false, multiple: false, answers: answers(3, 1) }],
        },
      ]);
    });
    expect(calls.filter(({ url }) => url.pathname.includes('/messages/'))).toHaveLength(1);

    dispatch('MESSAGE_UPDATE', {
      ...direct,
      id: 'p-1',
      poll: poll([4, 1], true),
      edited_timestamp: null,
    });
    await soon(async () => {
      expect((await inbox()).messages).toMatchObject([
        { editedAt: null, blocks: [{ closed: true, answers: answers(4, 1) }] },
      ]);
    });
  });

  it('sends a member’s poll and counts its votes', async () => {
    const { calls, owner, dispatch, inbox } = await discordBot('org-arrive-ask');

    dispatch('MESSAGE_CREATE', { ...direct, id: 'm-1', content: 'I need a tent' });
    await soon(async () => {
      expect((await inbox()).messages).toHaveLength(1);
    });

    const conversationId = (await inbox()).conversation?.id ?? '';
    const ask = { conversationId, content: 'Which size fits?' };
    const two = { answers: ['Small', 'Large'], hours: 72 as const };

    // A note isn't sent, so it can't ask.
    await expect(
      owner.conversations.messages.create({ ...ask, poll: two, internal: true }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    const sent = await owner.conversations.messages.create({ ...ask, poll: two });

    await runQueued();
    expect(calls.at(-1)?.body).toMatchObject({
      payload_json: JSON.stringify({
        poll: {
          question: { text: 'Which size fits?' },
          answers: [{ poll_media: { text: 'Small' } }, { poll_media: { text: 'Large' } }],
          duration: 72,
          allow_multiselect: false,
        },
        attachments: [],
      }),
    });
    await expect(
      owner.conversations.messages.update({ id: sent.id, content: 'Which colour?' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    dispatch('MESSAGE_POLL_VOTE_ADD', { user_id: 'user-6', answer_id: 1, message_id: 'p-1' });
    await soon(async () => {
      expect((await inbox()).messages[0]).toMatchObject({
        content: 'Which size fits?',
        blocks: [{ kind: 'poll', closed: false, answers: answers(3, 1) }],
      });
    });
  });
});

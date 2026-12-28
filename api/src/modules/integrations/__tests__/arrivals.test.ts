import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { JOBS } from '#/core.ts';
import { customerFor } from '#/modules/inbox/customers.ts';
import { receive } from '#/modules/inbox/receive.ts';
import { clientAs } from '#/test/member.ts';
import {
  channelFor,
  fakeProviders,
  fixture,
  runJob,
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

const Posted = z.object({ payload_json: z.string() });

const Payload = z.object({ content: z.string() });

/**
 * A customer's Discord channel in `orgId`, and what Discord was sent there. Discord fails the
 * second message once.
 */
const discordChannel = async (orgId: string) => {
  const posted: string[] = [];
  let down = true;

  const calls = fakeProviders(({ url, method, body }) => {
    if (url.pathname.endsWith('/applications/@me')) return { id: 'app-8' };

    if (!url.pathname.includes('/channels/')) return { id: 'bot-8', username: 'long-bot' };

    if (method === 'DELETE') return new Response(null, { status: 204 });

    if (method === 'PATCH') return { id: url.pathname.split('/').at(-1), channel_id: 'dm-8' };

    if (posted.length === 1 && down) {
      down = false;

      return Response.json({ message: 'Service unavailable' }, { status: 503 });
    }

    posted.push(Payload.parse(JSON.parse(Posted.parse(body).payload_json)).content);

    return { id: `sent-${posted.length}`, channel_id: 'dm-8' };
  });

  const owner = clientAs(orgId);
  const account = await owner.integrations.discord.connect({ token: 'long-token-abcdefghijkl' });
  const integration = await channelFor(orgId, 'discord', account.id);
  const sender = { source: 'discord', externalId: 'user-8', firstName: 'Bat' };

  const { conversationId } = await receive(orgId, {
    integrationId: integration.id,
    customerId: await customerFor(orgId, sender),
    externalConversationId: 'dm-8',
    externalId: 'asked-8',
    content: 'How do I install it?',
  });

  return { calls, posted, owner, conversationId };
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

describe('a long Discord reply', () => {
  it('goes out in parts, each once, and an edit changes what was sent', async () => {
    const orgId = 'org-arrive-long';
    const { calls, posted, owner, conversationId } = await discordChannel(orgId);

    // A code block longer than one Discord message, between two lines of text.
    const code = Array.from({ length: 90 }, (_, line) => `  run --step ${line} --verbose`);
    const content = ['Run this:', '```sh', ...code, '```', 'Then restart.'].join('\n');
    const reply = await owner.conversations.messages.create({ conversationId, content });
    const job = { orgId, name: JOBS.send.name, payload: { messageId: reply.id } };

    asked.jobs.length = 0;
    await expect(runJob(job, 1)).rejects.toThrow('Service unavailable');
    await runJob(job, 2);

    expect(posted).toHaveLength(2);

    for (const part of posted) {
      expect(part.length).toBeLessThanOrEqual(2000);
      expect(part.match(/```/g)).toHaveLength(2);
    }

    // The second message opens the block again and keeps the code's indentation.
    expect(posted[1]).toMatch(/^```sh\n {2}run --step /);

    const lines = posted.flatMap((part) => part.split('\n'));

    expect(lines.filter((line) => line.startsWith('  run'))).toEqual(code);

    const current = async () =>
      (await owner.conversations.messages.list({ conversationId })).messages.find(
        (message) => message.id === reply.id,
      );

    expect(await current()).toMatchObject({ deliveryStatus: 'sent', externalId: 'sent-1' });

    // A shorter text fills the first message, and the second goes.
    const before = calls.length;

    await owner.conversations.messages.update({ id: reply.id, content: 'Just restart.' });
    expect(calls.slice(before)).toMatchObject([
      { method: 'PATCH', body: { content: 'Just restart.' } },
      { method: 'DELETE' },
    ]);
    expect(calls.slice(before).map(({ url }) => url.pathname.split('/').at(-1))).toEqual([
      'sent-1',
      'sent-2',
    ]);

    // One message can't become two in place, so nothing changes.
    await expect(
      owner.conversations.messages.update({ id: reply.id, content }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(calls).toHaveLength(before + 2);
    expect(await current()).toMatchObject({ content: 'Just restart.', externalId: 'sent-1' });
  });
});

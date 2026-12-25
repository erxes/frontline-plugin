import { expect, it, vi } from 'vite-plus/test';
import { JOBS } from '#/core.ts';
import { clientAs } from '#/test/member.ts';
import {
  conversationWith,
  fakeProviders,
  runJob,
  runQueued,
  serve,
  type ProviderCall,
} from './fakes.ts';
import { batch, business, connectPhone, from, question, signature } from './whatsappGraph.ts';

vi.mock('#/core.ts', async (original) =>
  (await import('./standIns.ts')).coreStandIn(await original()),
);

vi.mock('@erxes/plugin-sdk', async (original) =>
  (await import('./standIns.ts')).sdkStandIn(await original()),
);

const { get, deliver } = serve();
const post = (raw: string) => deliver('/whatsapp', raw, signature(raw));

it('verifies the exact token and authenticates the original bytes before parsing', async () => {
  const path = '/whatsapp?hub.mode=subscribe&hub.challenge=347&hub.verify_token=';
  expect((await get(path + 'no')).status).toBe(403);
  expect(await (await get(path + 'test-whatsapp-verify')).text()).toBe('347');
  const body = batch('77', '88', [question]);
  expect(await deliver('/whatsapp', body)).toBe(401);
  expect(await deliver('/whatsapp', body + ' ', signature(body))).toBe(401);
  expect(await post(body)).toBe(200);
});

it('converges on a core contact and one thread under concurrent retries, scoped by WABA and number', async () => {
  fakeProviders(business('21', '2021'));
  const { owner, account } = await connectPhone('receive', '21', '2021');
  const raw = batch('21', '2021', [question, { ...question, id: 'wamid.second' }]);
  expect(await post(batch('20', '2021', [question]))).toBe(200);
  expect((await owner.conversations.list({})).totalCount).toBe(0);
  expect(await Promise.all([post(raw), post(raw), post(raw)])).toEqual([200, 200, 200]);
  const result = await owner.conversations.list({});
  expect(result.totalCount).toBe(1);
  expect(result.conversations[0]).toMatchObject({
    kind: 'whatsapp',
    customerId: 'customer-+' + from,
    externalId: from,
    messageCount: 2,
  });
  const conversationId = await conversationWith('receive', from);
  const { messages } = await owner.conversations.messages.list({ conversationId });
  expect(messages).toHaveLength(2);
  expect(messages.map((message) => message.externalId)).toEqual(['wamid.second', question.id]);
  expect(messages.every((message) => message.mailFrom === null)).toBe(true);
  expect(messages).toContainEqual(
    expect.objectContaining({
      externalId: question.id,
      content: 'Hello',
      createdAt: new Date(1777000000000),
    }),
  );
  expect((await clientAs('other').conversations.list({})).totalCount).toBe(0);
  await owner.integrations.accounts.remove({ ids: [account.id] });
  expect(await post(batch('21', '2021', [{ ...question, id: 'new' }]))).toBe(200);
  expect((await owner.conversations.messages.list({ conversationId })).messages).toHaveLength(2);
});

it('retries temporary media errors while keeping later messages and stores safe files in core once', async () => {
  let failed = true;

  const calls = fakeProviders((call) => {
    if (call.url.pathname.endsWith('/555')) {
      if (failed) return new Response(null, { status: 503 });

      return { url: 'https://lookaside.fbsbx.com/abc', mime_type: 'image/jpeg', file_size: 4 };
    }

    if (call.url.hostname === 'lookaside.fbsbx.com')
      return new Response('file', { headers: { 'content-type': 'image/jpeg' } });

    return business('22', '2022')(call);
  });

  const { owner } = await connectPhone('media', '22', '2022');

  const raw = batch('22', '2022', [
    {
      from,
      id: 'image',
      type: 'image',
      timestamp: String(Math.floor(Date.now() / 1000)),
      image: { id: '555', mime_type: 'image/jpeg', caption: 'Photo', filename: '../unsafe.svg' },
    },
    { id: 123 },
    question,
    {
      from,
      id: 'reply',
      context: { id: question.id },
      type: 'interactive',
      interactive: { button_reply: { id: '42', title: 'Yes' } },
    },
    { from, id: 'geo', type: 'location', location: { latitude: 12, longitude: 45 } },
    {
      from,
      id: 'card',
      type: 'contacts',
      contacts: [{ name: { formatted_name: 'Ari' }, phones: [{ phone: '123' }] }],
    },
    {
      from,
      id: 'bad',
      type: 'document',
      document: { id: '556', mime_type: 'text/html', filename: 'danger.html' },
    },
  ]);

  expect(await post(raw)).toBe(503);
  const conversationId = await conversationWith('media', from);
  const list = async () => (await owner.conversations.messages.list({ conversationId })).messages;
  const first = await list();
  expect(first).toHaveLength(5);
  expect(first.map((m) => m.content)).toEqual(
    expect.arrayContaining([
      'Yes',
      'Hello',
      'Ari · 123',
      expect.stringContaining('maps.google.com'),
      expect.stringContaining('could not be saved'),
    ]),
  );
  expect(first.find((m) => m.externalId === 'reply')?.replyToId).toBe(
    first.find((m) => m.externalId === question.id)?.id,
  );
  failed = false;
  expect(await post(raw)).toBe(200);
  expect(await post(raw)).toBe(200);
  const kept = await list();
  const thread = await owner.conversations.get({ id: conversationId });
  expect(thread.content).toContain('could not be saved');
  expect(kept).toHaveLength(6);
  expect(kept.find((m) => m.externalId === 'image')?.attachments[0]).toMatchObject({
    name: 'unsafe.svg.jpg',
    type: 'image/jpeg',
    size: 4,
  });
  expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  expect(calls.find((c) => c.url.hostname === 'lookaside.fbsbx.com')?.authorization).toBe(
    'Bearer business-token',
  );
});

const chatting = async (orgId: string, id: string) => {
  const phone = '20' + id;
  const { owner } = await connectPhone(orgId, id, phone);
  expect(await post(batch(id, phone, [question]))).toBe(200);
  const conversationId = await conversationWith(orgId, from);
  const api = owner.conversations.messages;
  const list = async () => (await api.list({ conversationId })).messages;

  const status = (wamid: string, state: string) =>
    post(batch(id, phone, [], [{ id: wamid, status: state, errors: [{ code: 131047 }] }]));

  return { api, conversationId, list, status };
};

const sends = (calls: ProviderCall[]) =>
  calls.filter((c) => c.url.pathname.endsWith('/messages')).map((c) => c.body);

it('formats and quotes a split reply, uploads the document last and joins early receipts', async () => {
  let count = 0;

  const calls = fakeProviders(async (call) => {
    if (call.url.pathname.endsWith('/media')) return { id: '900' };

    if (!call.url.pathname.endsWith('/messages')) return business('23', '2023')(call);
    const id = 'out.' + ++count;
    expect(await post(batch('23', '2023', [], [{ id, status: 'delivered' }]))).toBe(200);

    return { messages: [{ id }] };
  });

  const { api, conversationId, list, status } = await chatting('send', '23');
  const [incoming] = await list();

  const reply = await api.create({
    conversationId,
    html: `<p><strong>Hello</strong> ${'a'.repeat(4090)}</p>`,
    replyToId: incoming?.id,
    attachments: [{ url: '/core/v1/files/test/download', name: 'test.txt' }],
  });

  await runQueued();
  expect(sends(calls)).toMatchObject([
    { to: from, context: { message_id: question.id }, type: 'text', text: { body: '*Hello*' } },
    { type: 'text', text: { body: 'a'.repeat(4090) } },
    { type: 'document', document: { id: '900', filename: 'test.txt' } },
  ]);
  const current = async () => (await list()).find((m) => m.id === reply.id);
  expect(await current()).toMatchObject({ deliveryStatus: 'delivered', externalId: 'out.1' });
  await status('out.1', 'read');
  expect((await current())?.deliveryStatus).toBe('delivered');
  await Promise.all([status('out.2', 'read'), status('out.3', 'read')]);
  await status('out.1', 'sent');
  await status('out.3', 'failed');
  expect((await current())?.deliveryStatus).toBe('read');
  expect((await list()).filter((m) => m.internal)).toHaveLength(0);
  await post(
    batch('23', '2023', [{ ...question, id: 'quoted-document', context: { id: 'out.3' } }]),
  );
  expect((await list()).find((m) => m.externalId === 'quoted-document')?.replyToId).toBe(reply.id);
});

it('resumes a partial send and adds one note for a repeated failure, retrying just the failed part', async () => {
  let count = 0;

  const calls = fakeProviders((call) => {
    if (!call.url.pathname.endsWith('/messages')) return business('24', '2024')(call);
    count += 1;

    return count === 2 ? new Response(null, { status: 503 }) : { messages: [{ id: 'p' + count }] };
  });

  const { api, conversationId, list, status } = await chatting('partial', '24');
  const { id } = await api.create({ conversationId, content: 'A'.repeat(4096) + 'B' });
  await expect(runQueued()).rejects.toThrow('503');
  await runJob({ orgId: 'partial', name: JOBS.send.name, payload: { messageId: id } }, 2);
  expect(sends(calls)).toMatchObject([
    { text: { body: 'A'.repeat(4096) } },
    { text: { body: 'B' } },
    { text: { body: 'B' } },
  ]);
  await Promise.all([status('p3', 'failed'), status('p3', 'failed')]);
  await status('p3', 'delivered');
  const all = await list();
  expect(all.find((m) => m.id === id)?.deliveryStatus).toBe('failed');
  const notes = all.filter((m) => m.internal);
  expect(notes).toHaveLength(1);
  expect(notes[0]?.content).toContain('24-hour');
  await api.retry({ id });
  await runQueued();
  expect(sends(calls)).toHaveLength(4);
  expect(sends(calls).at(-1)).toMatchObject({ text: { body: 'B' } });
  expect((await list()).find((m) => m.id === id)?.deliveryStatus).toBe('sent');
});

it('sends locations and interactive options and refuses an invalid combination', async () => {
  let serial = 0;

  const calls = fakeProviders((call) =>
    call.url.pathname.endsWith('/messages')
      ? { messages: [{ id: String(++serial) }] }
      : business('25', '2025')(call),
  );

  const { api, conversationId, list } = await chatting('options', '25');
  await expect(api.create({ conversationId, content: 'bad', latitude: 22 })).rejects.toMatchObject({
    code: 'BAD_REQUEST',
  });
  await api.create({ conversationId, content: 'Ulaanbaatar', latitude: 47.9, longitude: 106.9 });
  await runQueued();
  await api.create({ conversationId, content: 'Confirm?', replyButtons: ['Yes', 'No'] });
  await runQueued();
  const kept = await list();
  expect(kept.find((m) => m.content === 'Ulaanbaatar')).toMatchObject({
    latitude: 47.9,
    longitude: 106.9,
  });
  expect(kept.find((m) => m.content === 'Confirm?')?.replyButtons).toEqual(['Yes', 'No']);
  expect(sends(calls)).toMatchObject([
    { type: 'location', location: { latitude: 47.9, longitude: 106.9, name: 'Ulaanbaatar' } },
    {
      type: 'interactive',
      interactive: {
        action: { buttons: [{ reply: { title: 'Yes' } }, { reply: { title: 'No' } }] },
      },
    },
  ]);
});

it('marks a revoked token broken without retrying or exposing Graph errors', async () => {
  const calls = fakeProviders((call) =>
    call.url.pathname.endsWith('/messages')
      ? Response.json({ error: { code: 190, message: 'revoked business-token' } }, { status: 401 })
      : business('26', '2026')(call),
  );

  const { api, conversationId, list } = await chatting('expired', '26');
  const message = await api.create({ conversationId, content: 'Hello again' });
  await runQueued();
  await runJob({ orgId: 'expired', name: JOBS.send.name, payload: { messageId: message.id } }, 2);
  expect(sends(calls)).toHaveLength(1);
  const rows = await list();
  expect(rows.find((m) => m.id === message.id)?.deliveryStatus).toBe('failed');
  expect(rows.find((m) => m.internal)?.content).toContain('Reconnect');
  const accounts = await clientAs('expired').integrations.accounts.list({});
  expect(accounts.accounts[0]?.status).toBe('broken');
  expect(JSON.stringify([accounts, rows])).not.toContain('business-token');
});

it('guards media downloads against redirects to unrelated hosts, mismatched MIME types and oversized data', async () => {
  const calls = fakeProviders((call) => {
    const url = 'https://lookaside.fbsbx.com/ok';

    if (call.url.pathname.endsWith('/601'))
      return { url: 'https://example.org/', file_size: 4, mime_type: 'image/png' };

    if (call.url.pathname.endsWith('/602')) return { url, file_size: 4, mime_type: 'text/html' };

    if (call.url.pathname.endsWith('/603'))
      return { url, file_size: 7000000, mime_type: 'image/png' };

    return business('27', '2027')(call);
  });

  const { owner } = await connectPhone('invalid-files', '27', '2027');

  const files = ['601', '602', '603'].map((id) => ({
    id: 'm' + id,
    type: 'image',
    from,
    image: { id, mime_type: 'image/png' },
  }));

  expect(await post(batch('27', '2027', files))).toBe(200);
  const conversationId = await conversationWith('invalid-files', from);
  const { messages } = await owner.conversations.messages.list({ conversationId });
  expect(messages).toHaveLength(3);
  expect(
    messages.every((m) => m.content.includes('could not be saved') && !m.attachments.length),
  ).toBe(true);
  expect(calls.every((call) => call.url.hostname === 'graph.facebook.com')).toBe(true);
});

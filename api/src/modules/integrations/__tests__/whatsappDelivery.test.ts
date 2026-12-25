import { expect, it, vi } from 'vite-plus/test';
import { JOBS } from '#/core.ts';
import { conversationWith, fakeProviders, runJob, runQueued, serve } from './fakes.ts';
import { batch, business, connectPhone, from, question, signature } from './whatsappGraph.ts';

vi.mock('#/core.ts', async (original) =>
  (await import('./standIns.ts')).coreStandIn(await original()),
);

vi.mock('@erxes/plugin-sdk', async (original) =>
  (await import('./standIns.ts')).sdkStandIn(await original()),
);

const { deliver } = serve();
const post = (raw: string) => deliver('/whatsapp', raw, signature(raw));

it('round trips a photo, voice recording, video and PDF through core in order', async () => {
  const files = [
    { type: 'image', id: '601', mime: 'image/png', name: '601.png' },
    { type: 'audio', id: '602', mime: 'audio/ogg', name: '602.ogg' },
    { type: 'video', id: '603', mime: 'video/mp4', name: '603.mp4' },
    { type: 'document', id: '604', mime: 'application/pdf', name: '604.pdf' },
  ];

  let media = 0;
  let sent = 0;

  const calls = fakeProviders((call) => {
    const path = call.url.pathname;
    const file = files.find((item) => path.endsWith('/' + item.id));

    if (file) {
      if (call.url.hostname === 'lookaside.fbsbx.com')
        return new Response('file', { headers: { 'content-type': file.mime } });

      return { url: 'https://lookaside.fbsbx.com/' + file.id, mime_type: file.mime, file_size: 4 };
    }

    if (path.endsWith('/media')) return { id: String(++media) };

    if (path.endsWith('/messages')) return { messages: [{ id: 'returned-' + ++sent }] };

    return business('31', '3031')(call);
  });

  const { owner } = await connectPhone('files', '31', '3031');

  const incoming = files.map(({ type, id, mime }) => ({
    from,
    id: 'in-' + id,
    type,
    [type]: {
      id,
      mime_type: type === 'audio' ? 'audio/ogg; codecs=opus' : mime,
      voice: type === 'audio',
    },
  }));

  expect(await post(batch('31', '3031', incoming))).toBe(200);

  const metadata = calls.filter(
    (c) =>
      c.url.hostname === 'graph.facebook.com' &&
      files.some((file) => c.url.pathname.endsWith('/' + file.id)),
  );

  expect(metadata.map((c) => c.url.searchParams.get('phone_number_id'))).toEqual(
    files.map(() => '3031'),
  );
  const conversationId = await conversationWith('files', from);
  const api = owner.conversations.messages;
  const { messages } = await api.list({ conversationId });

  const attachments = files.flatMap(
    ({ id }) => messages.find((m) => m.externalId === 'in-' + id)?.attachments ?? [],
  );

  expect(attachments).toMatchObject(
    files.map((file) => ({ name: file.name, type: file.mime, size: 4 })),
  );
  const reply = await api.create({ conversationId, attachments });
  await runQueued();

  const requests = calls.filter(
    (c) =>
      c.url.hostname === 'graph.facebook.com' &&
      c.method === 'POST' &&
      !c.url.pathname.endsWith('/subscribed_apps'),
  );

  expect(requests.map((c) => c.body)).toMatchObject(
    files.flatMap((file, index) => [
      {
        messaging_product: 'whatsapp',
        type: file.mime,
        file: { name: file.name, type: file.mime, size: 4 },
      },
      { type: file.type, [file.type]: { id: String(index + 1) } },
    ]),
  );
  expect(
    (await api.list({ conversationId })).messages.find((m) => m.id === reply.id)?.deliveryStatus,
  ).toBe('sent');
});

it('answers a business-scoped contact when Meta omits the phone number', async () => {
  const calls = fakeProviders((call) =>
    call.url.pathname.endsWith('/messages')
      ? { messages: [{ id: 'out' }] }
      : business('32', '3032')(call),
  );

  const { owner } = await connectPhone('scoped', '32', '3032');
  const incoming = { ...question, from: undefined, from_user_id: 'US.abc' };
  const raw = batch('32', '3032', [incoming]);
  expect(await Promise.all([post(raw), post(raw)])).toEqual([200, 200]);
  const { conversations } = await owner.conversations.list({});
  expect(conversations).toHaveLength(1);
  const conversationId = await conversationWith('scoped', '32:US.abc');
  await owner.conversations.messages.create({ conversationId, content: 'Reply' });
  await runQueued();
  const request = calls.find((c) => c.url.pathname.endsWith('/messages'))?.body;
  expect(request).toMatchObject({ recipient: 'US.abc' });
  expect(request).not.toHaveProperty('to');
});

it('preserves one customer across two numbers with separate conversations and receipts', async () => {
  const calls = fakeProviders((call) =>
    call.url.pathname.endsWith('/messages')
      ? { messages: [{ id: 'out' }] }
      : business('33', '3033')(call),
  );

  const { owner } = await connectPhone('two-numbers', '33', '3033');
  const signup = await owner.integrations.whatsapp.finish({ code: 'second', wabaId: '33' });
  const channel = await owner.channels.create({ name: 'Other number' });
  await owner.integrations.whatsapp.connect({
    id: signup.id,
    phoneNumberId: '30332',
    pin: '102030',
    channelId: channel.id,
  });

  for (const phone of ['3033', '30332'])
    expect(await post(batch('33', phone, [{ ...question, id: 'q.' + phone }]))).toBe(200);
  const { conversations } = await owner.conversations.list({});
  expect(conversations).toHaveLength(2);
  expect(new Set(conversations.map((c) => c.customerId)).size).toBe(1);
  const conversationId = conversations.find((c) => c.channelId === channel.id)?.id ?? '';
  const api = owner.conversations.messages;
  const message = await api.create({ conversationId, content: 'One' });
  await runQueued();
  expect(
    calls.filter((c) => c.url.pathname.endsWith('/messages')).map((c) => c.url.pathname),
  ).toEqual(['/v25.0/30332/messages']);

  const current = async () =>
    (await api.list({ conversationId })).messages.find((m) => m.id === message.id)?.deliveryStatus;

  const receipt = [{ id: 'out', status: 'read' }];
  expect(await post(batch('33', '3033', [], receipt))).toBe(200);
  expect(await current()).toBe('sent');
  expect(await post(batch('33', '30332', [], receipt))).toBe(200);
  expect(await current()).toBe('read');
});

it('does not automatically repeat an uncertain POST and reports it privately', async () => {
  const calls = fakeProviders((call) => {
    if (call.url.pathname.endsWith('/messages')) throw new TypeError('Connection dropped');

    return business('34', '3034')(call);
  });

  const { owner } = await connectPhone('uncertain', '34', '3034');
  expect(await post(batch('34', '3034', [question]))).toBe(200);
  const conversationId = await conversationWith('uncertain', from);
  const api = owner.conversations.messages;
  const { id } = await api.create({ conversationId, content: 'Hello again' });
  await runQueued();
  await runJob({ orgId: 'uncertain', name: JOBS.send.name, payload: { messageId: id } }, 2);
  const { messages } = await api.list({ conversationId });
  expect(messages.find((m) => m.id === id)?.deliveryStatus).toBe('failed');
  const notes = messages.filter((m) => m.internal);
  expect(notes).toHaveLength(1);
  expect(notes[0]?.content).toContain('before retrying');
  expect(calls.filter((c) => c.url.pathname.endsWith('/messages'))).toHaveLength(1);
});

it.each([true, false])(
  'keeps one customer and thread when Meta changes phone visibility (user first %s)',
  async (hiddenFirst) => {
    const orgId = hiddenFirst ? 'reveal' : 'conceal';
    const waba = hiddenFirst ? '35' : '36';
    const phone = '30' + waba;

    const calls = fakeProviders((call) =>
      call.url.pathname.endsWith('/messages')
        ? { messages: [{ id: 'out' }] }
        : business(waba, phone)(call),
    );

    const { owner } = await connectPhone(orgId, waba, phone);
    const hidden = { ...question, from: undefined, from_user_id: 'US.777' };
    const joined = { ...question, id: 'pair', from_user_id: 'US.777' };
    const visible = { ...question, id: 'phone' };
    const first = hiddenFirst ? hidden : visible;
    const last = hiddenFirst ? visible : hidden;

    expect(await post(batch(waba, phone, [first]))).toBe(200);
    const original = (await owner.conversations.list({})).conversations[0];
    const pair = batch(waba, phone, [joined]);
    expect(await Promise.all([post(pair), post(pair)])).toEqual([200, 200]);
    expect(await post(batch(waba, phone, [last]))).toBe(200);
    const { conversations } = await owner.conversations.list({});
    expect(conversations).toHaveLength(1);
    expect(conversations[0]).toMatchObject({ id: original?.id, messageCount: 3 });
    const conversationId = original?.id ?? '';
    const api = owner.conversations.messages;
    const { messages } = await api.list({ conversationId });
    expect(messages.every((item) => item.customerId === original?.customerId)).toBe(true);
    await api.create({ conversationId, content: 'Hi' });
    await runQueued();
    const to = calls.find((call) => call.url.pathname.endsWith('/messages'))?.body;
    expect(to).toMatchObject(hiddenFirst ? { recipient: 'US.777' } : { to: from });
  },
);

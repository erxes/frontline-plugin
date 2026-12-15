import { describe, expect, it, vi } from 'vite-plus/test';
import { withOrg } from '#/db/client.ts';
import { customerLinks } from '#/db/inbox.ts';
import { clientAs } from '#/test/member.ts';
import { channelFor, runQueued } from '../../integrations/__tests__/fakes.ts';
import { pbxServer } from './pbx.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

const { deliver } = pbxServer();

const realFetch = globalThis.fetch;

/** CallPro's recordings at `rec.callpro.test`, and core's storage; the test's server is itself. */
const fakeCallPro = () => {
  const asked: string[] = [];

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new globalThis.Request(input, init);
    const url = new URL(request.url);

    if (url.hostname === '127.0.0.1') return realFetch(request);

    if (url.hostname === 'files.core.test') return new Response(null, { status: 200 });

    asked.push(url.toString());

    return new Response(new Uint8Array([73, 68, 51, 4]), {
      headers: { 'content-type': 'audio/mpeg' },
    });
  });

  return asked;
};

/** A CallPro line in `orgId` in a channel, and where CallPro posts its calls. */
const connectLine = async (orgId: string, recordUrl = '') => {
  const owner = clientAs(orgId);
  const account = await owner.integrations.callpro.connect({ phone: '75557777', recordUrl });

  await channelFor(orgId, 'callpro', account.id);

  const { webhookUrl } = await owner.integrations.call.settings({ accountId: account.id });
  const path = new URL(webhookUrl ?? '').pathname.replace('/api/public/webhooks', '');

  return { owner, account, path };
};

const post = (path: string, event: Record<string, string>) =>
  deliver(path, JSON.stringify({ numberTo: '75557777', ...event }));

const callProEvent = (disp: string) =>
  JSON.stringify({ callID: 'cp-1', numberFrom: '99887766', numberTo: '75557777', disp });

describe('calls through CallPro', () => {
  it('takes each call at the line address and settles it from its disposition', async () => {
    const owner = clientAs('org-callpro-a');
    const account = await owner.integrations.callpro.connect({ phone: '75557777' });

    await channelFor('org-callpro-a', 'callpro', account.id);

    const { webhookUrl } = await owner.integrations.call.settings({ accountId: account.id });
    const path = new URL(webhookUrl ?? '').pathname.replace('/api/public/webhooks', '');

    expect(await deliver('/callpro/no-such-key', callProEvent('ANSWERED'))).toBe(404);
    expect(await deliver(path, callProEvent('RINGING'))).toBe(200);
    expect((await owner.calls.list({})).calls).toMatchObject([{ status: 'ringing' }]);

    // CallPro rings no softphone: the channel's members' browsers ring for it.
    expect(await owner.calls.ringing({})).toMatchObject([
      { status: 'ringing', customerPhone: '99887766', accountName: '75557777' },
    ]);
    expect(await clientAs('org-callpro-b').calls.ringing({})).toEqual([]);
    await expect(clientAs('org-callpro-a', []).calls.ringing({})).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    expect(await deliver(path, callProEvent('ANSWERED'))).toBe(200);
    expect(await owner.calls.ringing({})).toEqual([]);

    const { calls } = await owner.calls.list({});

    expect(calls).toMatchObject([
      { status: 'answered', customerPhone: '99887766', number: '75557777', provider: 'callpro' },
    ]);
    await expect(owner.calls.fetchRecording({ id: calls[0]?.id ?? '' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('asks which customer a call is with when several share the number', async () => {
    fakeCallPro();

    const { owner, path } = await connectLine('org-callpro-shared');

    expect(await post(path, { callID: 'cp-s', numberFrom: '88112200', disp: 'RINGING' })).toBe(200);

    // The number's own customer first, then the others with it, as core writes it or not.
    const [call] = await owner.calls.ringing({});

    expect(call).toMatchObject({
      customerId: 'customer-88112200',
      sharedCustomerIds: ['customer-88112200', 'customer-tuya'],
    });

    const id = call?.id ?? '';

    await expect(
      owner.calls.setCustomer({ id, customerId: 'customer-other' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      clientAs('org-callpro-elsewhere').calls.setCustomer({ id, customerId: 'customer-tuya' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      clientAs('org-callpro-shared', []).calls.setCustomer({ id, customerId: 'customer-tuya' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Switching moves the call and its conversation to Tuya.
    expect(await owner.calls.setCustomer({ id, customerId: 'customer-tuya' })).toMatchObject({
      customerId: 'customer-tuya',
    });
    expect((await owner.conversations.list({})).conversations).toMatchObject([
      { customerId: 'customer-tuya', content: 'Incoming call from 88112200' },
    ]);

    // A number one customer has asks nothing.
    expect(await post(path, { callID: 'cp-one', numberFrom: '99887766', disp: 'RINGING' })).toBe(
      200,
    );
    expect(
      (await owner.calls.list({ search: '99887766' })).calls.map((one) => one.sharedCustomerIds),
    ).toEqual([[]]);
  });

  it('puts a call from a number linked to a customer core deleted on core’s customer for it', async () => {
    const { owner, path } = await connectLine('org-callpro-gone');

    await withOrg('org-callpro-gone', (tx) =>
      tx.insert(customerLinks).values({
        orgId: 'org-callpro-gone',
        source: 'phone',
        externalId: '99242228',
        customerId: 'customer-deleted',
      }),
    );

    expect(await post(path, { callID: 'cp-gone', numberFrom: '99242228', disp: 'RINGING' })).toBe(
      200,
    );
    expect(await owner.calls.ringing({})).toMatchObject([{ customerId: 'customer-99242228' }]);
    expect((await owner.conversations.list({})).conversations).toMatchObject([
      { customerId: 'customer-99242228', content: 'Incoming call from 99242228' },
    ]);
  });

  it("gives the call to the member behind CallPro's operator, and keeps its recording", async () => {
    const recordings = fakeCallPro();

    const { owner, account, path } = await connectLine(
      'org-callpro-owner',
      'https://rec.callpro.test/record?key=k1',
    );

    // A recordings address on the API's own network is refused.
    await expect(
      owner.integrations.callpro.saveSettings({
        accountId: account.id,
        recordUrl: 'http://127.0.0.1/record',
        operators: [],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    await owner.integrations.callpro.saveSettings({
      accountId: account.id,
      recordUrl: 'https://rec.callpro.test/record?key=k1',
      operators: [{ userId: 'user-saraa', extension: '101' }],
    });

    expect(
      (await owner.integrations.call.settings({ accountId: account.id })).operators,
    ).toMatchObject([{ userId: 'user-saraa', extension: '101' }]);

    const event = { callID: 'cp-o', numberFrom: '99887766', owner: '101' };

    expect(await post(path, { ...event, disp: 'RINGING' })).toBe(200);
    expect((await owner.conversations.list({})).conversations).toMatchObject([
      { assigneeId: 'user-saraa', callDirection: 'incoming', callStatus: 'ringing' },
    ]);

    expect(await post(path, { ...event, disp: 'ANSWERED' })).toBe(200);
    await runQueued();

    expect(recordings).toEqual(['https://rec.callpro.test/record?key=k1&id=cp-o']);
    expect((await owner.calls.list({})).calls).toMatchObject([
      {
        status: 'answered',
        answeredBy: 'user-saraa',
        extension: '101',
        recording: { name: 'cp-o.mp3', type: 'audio/mpeg' },
      },
    ]);

    // An operator number nobody has assigns nobody.
    expect(
      await post(path, { callID: 'cp-x', numberFrom: '99880000', owner: '999', disp: 'RINGING' }),
    ).toBe(200);
    expect((await owner.calls.list({ search: '99880000' })).calls).toMatchObject([
      { answeredBy: null },
    ]);
  });
});

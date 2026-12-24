import { expect, it, vi } from 'vite-plus/test';
import { clientAs } from '#/test/member.ts';
import { fakeProviders, serve } from './fakes.ts';
import { business, signup } from './whatsappGraph.ts';

vi.mock('#/core.ts', async (original) =>
  (await import('./standIns.ts')).coreStandIn(await original()),
);

vi.mock('@erxes/plugin-sdk', async (original) =>
  (await import('./standIns.ts')).sdkStandIn(await original()),
);

const { ui } = serve();

it('exchanges the code server-side and scopes pending sessions to the member', async () => {
  const calls = fakeProviders(business('11'));
  const api = clientAs('alpha').integrations.whatsapp;
  expect(await api.config({})).toEqual({
    appId: '123',
    configId: '456',
    graphVersion: 'v25.0',
    signupOrigin: 'https://signup.e2e.test',
    signupWindow: true,
  });
  const pending = await signup('alpha', '11');
  expect(pending.phones).toHaveLength(2);
  expect(pending.businessName).toBe('Acme');
  expect(JSON.stringify(pending)).not.toContain('business-token');
  expect(calls[0]?.url.searchParams.get('code')).toBe('signup-code');
  expect(calls[1]?.url.searchParams.get('input_token')).toBe('business-token');
  const input = { id: pending.id, phoneNumberId: '1001' };

  for (const other of [clientAs('beta'), clientAs('alpha', undefined, 'someone')]) {
    await expect(other.integrations.whatsapp.connect(input)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  }

  await api.cancel(input);
  await expect(api.connect(input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(clientAs('alpha', []).integrations.whatsapp.config({})).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
});

it('connects a number with a system user token and never returns it', async () => {
  const calls = fakeProviders(business('18', '1018'));
  const owner = clientAs('token');
  const api = owner.integrations.whatsapp;
  const input = { token: 'business-token', wabaId: '18' };
  await expect(clientAs('token', []).integrations.whatsapp.withToken(input)).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  const pending = await api.withToken(input);
  expect(pending.phones).toHaveLength(2);
  expect(JSON.stringify(pending)).not.toContain('business-token');
  expect(calls.some((call) => call.url.pathname.endsWith('/oauth/access_token'))).toBe(false);
  await expect(
    clientAs('beta').integrations.whatsapp.connect({ id: pending.id, phoneNumberId: '1018' }),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  const account = await api.connect({ id: pending.id, phoneNumberId: '1018' });
  expect(account.externalId).toBe('1018');
  expect(JSON.stringify(await owner.integrations.accounts.list({}))).not.toContain(
    'business-token',
  );
});

it('refuses a personal token', async () => {
  fakeProviders(business('19', '1019', { type: 'USER' }));
  await expect(
    clientAs('personal').integrations.whatsapp.withToken({ token: 'mine', wabaId: '19' }),
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
});

it.each([
  { is_valid: false },
  { type: 'USER' },
  { type: 'PAGE' },
  { app_id: '321' },
  { expires_at: 1 },
  { scopes: ['whatsapp_business_management'] },
  { granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: ['74'] }] },
])('rejects invalid business grants %j', async (grants) => {
  const calls = fakeProviders(business('12', '1012', grants));
  await expect(signup('bad-grants', '12')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  expect(calls).toHaveLength(2);
});

it('refreshes the verified name and phone details on repair', async () => {
  let renamed = false;
  fakeProviders((call) => {
    if (renamed && call.url.pathname.endsWith('/phone_numbers'))
      return {
        data: [
          {
            id: '1017',
            status: 'CONNECTED',
            verified_name: 'Updated',
            display_phone_number: '+1 555 1234',
          },
        ],
      };

    return business('17', '1017')(call);
  });
  const api = clientAs('renamed').integrations;
  const { id } = await signup('renamed', '17');
  const account = await api.whatsapp.connect({ id, phoneNumberId: '1017' });
  renamed = true;
  expect(await api.accounts.repair({ id: account.id })).toMatchObject({
    name: 'Updated · +1 555 1234',
    config: { displayPhoneNumber: '+1 555 1234', verifiedName: 'Updated', wabaId: '17' },
    status: 'healthy',
  });
});

it('checks number membership twice and registers only with an explicit PIN', async () => {
  const calls = fakeProviders(business('13', '1013'));
  const owner = clientAs('pin');
  const api = owner.integrations.whatsapp;
  await expect(signup('pin', '13', '12345')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  const { id } = await signup('pin', '13');
  await expect(api.connect({ id, phoneNumberId: '999' })).rejects.toMatchObject({
    code: 'BAD_REQUEST',
  });
  const input = { id, phoneNumberId: '10132' };
  await expect(api.connect(input)).rejects.toThrow('six-digit');
  await expect(api.connect({ ...input, pin: '121' })).rejects.toMatchObject({
    code: 'BAD_REQUEST',
  });
  expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  const account = await api.connect({ ...input, pin: '042781' });
  expect(account.externalId).toBe('10132');
  expect(calls.find((c) => c.url.pathname.endsWith('/register'))?.body).toEqual({
    messaging_product: 'whatsapp',
    pin: '042781',
  });
  expect(JSON.stringify(await owner.integrations.accounts.list({}))).not.toMatch(
    /042781|business-token|secret/,
  );
});

it('serializes competing WABA claims, rejects duplicate numbers and releases the last one', async () => {
  const calls = fakeProviders(business('14', '1014'));
  const owner = clientAs('claim');
  const { id } = await signup('claim', '14');
  const peer = await signup('rival', '14');
  const api = owner.integrations.whatsapp;
  const account = await api.connect({ id, phoneNumberId: '1014' });
  expect(calls.some((c) => c.url.pathname.endsWith('/register'))).toBe(false);
  await expect(
    clientAs('rival').integrations.whatsapp.connect({
      id: peer.id,
      phoneNumberId: '10142',
      pin: '123456',
    }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(signup('rival', '14')).rejects.toMatchObject({ code: 'CONFLICT' });
  const next = await signup('claim', '14');
  await expect(api.connect({ id: next.id, phoneNumberId: '1014' })).rejects.toMatchObject({
    code: 'CONFLICT',
  });
  const second = await api.connect({ id: next.id, phoneNumberId: '10142', pin: '123456' });
  const reconnect = await signup('claim', '14');
  expect(
    (await api.connect({ id: reconnect.id, reconnectId: account.id, phoneNumberId: '1014' })).id,
  ).toBe(account.id);
  expect((await owner.integrations.accounts.repair({ id: account.id })).status).toBe('healthy');
  await owner.integrations.accounts.remove({ ids: [second.id] });
  expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(0);
  await owner.integrations.accounts.remove({ ids: [account.id] });
  expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
  expect((await signup('rival', '14')).wabaId).toBe('14');
});

it('allows exactly one workspace through two simultaneous first connects', async () => {
  const calls = fakeProviders(business('15', '1015'));

  const attempts = await Promise.all(
    ['one', 'two'].map(async (org) => {
      const { id } = await signup(org, '15');

      return () => clientAs(org).integrations.whatsapp.connect({ id, phoneNumberId: '1015' });
    }),
  );

  const results = await Promise.allSettled(attempts.map((connect) => connect()));
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  expect(calls.filter((c) => c.url.pathname.endsWith('/subscribed_apps'))).toHaveLength(1);
});

it('rolls back a failed subscription and leaves the WABA available to another workspace', async () => {
  let refused = true;
  fakeProviders((call) => {
    if (refused && call.url.pathname.endsWith('/subscribed_apps'))
      return new Response(null, { status: 503 });

    return business('16', '1016')(call);
  });
  const api = clientAs('rollback').integrations;
  const { id } = await signup('rollback', '16');
  await expect(api.whatsapp.connect({ id, phoneNumberId: '1016' })).rejects.toMatchObject({
    code: 'BAD_REQUEST',
  });
  expect((await api.accounts.list({})).accounts).toEqual([]);
  refused = false;
  const peer = await signup('after-rollback', '16');
  await expect(
    clientAs('after-rollback').integrations.whatsapp.connect({
      id: peer.id,
      phoneNumberId: '1016',
    }),
  ).resolves.toMatchObject({ status: 'healthy' });
  await expect(api.whatsapp.connect({ id, phoneNumberId: '1016' })).rejects.toMatchObject({
    code: 'CONFLICT',
  });
});

/** The opener the served signup page was told to answer, if any. */
const writtenFor = async (opener: string) => {
  const response = await ui(`/whatsapp-signup.html?opener=${encodeURIComponent(opener)}`);

  return /name="signup-opener" content="([^"]*)"/.exec(await response.text())?.[1];
};

it('tells the signup page to answer only the erxes addresses on its list', async () => {
  for (const opener of ['https://web.e2e.test', 'https://acme.xos.e2e.test']) {
    expect(await writtenFor(opener)).toBe(encodeURIComponent(opener));
  }

  for (const opener of [
    'http://acme.xos.e2e.test',
    'https://xos.e2e.test',
    'https://a.b.xos.e2e.test',
    'https://acmexos.e2e.test',
    'https://acme.xos.e2e.test.evil.test',
    'https://evil.test/.xos.e2e.test',
    'https://web.e2e.test.evil.test',
  ]) {
    expect(await writtenFor(opener)).toBeUndefined();
  }
});

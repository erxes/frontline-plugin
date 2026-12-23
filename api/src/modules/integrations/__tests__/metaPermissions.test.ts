import { describe, expect, it, vi } from 'vite-plus/test';
import { withOrg } from '#/db/client.ts';
import { integrationAccounts } from '#/db/integrations.ts';
import type { MetaProvider } from '#/db/meta.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import { fakeProviders, graphApi, type ProviderCall } from './fakes.ts';
import { metaRefusal } from './metaComments.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const ALL = ['pages_messaging', 'instagram_manage_messages', 'instagram_manage_comments'];
const LOGIN = { is_valid: true, scopes: ALL };

const listed = (tasks?: string[]) => ({
  data: [
    {
      id: 'page-1',
      name: 'Shop',
      access_token: 'page-token-1',
      tasks,
      instagram_business_account: { id: 'ig-1', username: 'shop.mn' },
    },
  ],
});

const ofPage = ({ url }: ProviderCall) => url.searchParams.get('input_token') === 'page-token-1';

const grantedFor = (id: string) => ({
  data: { ...LOGIN, granular_scopes: [{ scope: 'pages_messaging', target_ids: [id] }] },
});

const connected = async (
  orgId: string,
  provider: MetaProvider,
  { login = { data: LOGIN }, tasks }: { login?: unknown; tasks?: string[] } = {},
) => {
  const calls = fakeProviders((call) => {
    if (call.url.pathname.endsWith('/debug_token'))
      return ofPage(call) ? login : { data: { is_valid: true, scopes: ALL } };

    return call.url.pathname.endsWith('/me/accounts') ? listed(tasks) : graphApi(call);
  });

  const owner = clientAs(orgId);

  const { accounts } = await owner.integrations.meta.connect({
    connectionId: 'fb-conn',
    pageIds: ['page-1'],
  });

  const accountId = accounts.find((account) => account.provider === provider)?.id ?? '';

  return {
    owner,
    accountId,
    asks: () => calls.filter((call) => call.url.pathname.endsWith('/debug_token') && ofPage(call)),
    check: () => owner.integrations.meta.permissions({ accountId }),
  };
};

describe('whether an account may send private replies', () => {
  it.each(['facebook', 'instagram'] as const)(
    'says a fresh %s account is ready, and shows no token',
    async (provider) => {
      const { owner, check, asks } = await connected(`org-perm-${provider}`, provider, {
        tasks: ['ADVERTISE', 'MESSAGING'],
      });

      const found = await check();

      expect(found).toEqual({
        canPrivateReply: true,
        tokenValid: true,
        hasMessagingPermission: true,
        hasMessagingTask: true,
        scopes: ALL,
        tasks: ['ADVERTISE', 'MESSAGING'],
        needsReconnect: false,
        reconnectPath: '/settings/integrations/facebook',
        reason: null,
      });
      expect(asks()[0]?.authorization).toBe('Bearer test-meta-app|test-meta-app-secret');

      const shown = JSON.stringify([found, await owner.integrations.accounts.list({})]);

      expect(shown).not.toMatch(/page-token|app-secret|user-token/);
    },
  );

  it('checks an account connected before core’s connection, with the install’s app', async () => {
    const { check, asks } = await connected('org-perm-legacy', 'facebook');

    await withOrg('org-perm-legacy', (tx) =>
      tx.update(integrationAccounts).set({ connectionId: null, config: {} }),
    );

    expect(await check()).toMatchObject({
      canPrivateReply: true,
      hasMessagingTask: null,
      tasks: [],
      needsReconnect: false,
    });
    expect(asks()).toHaveLength(1);
  });

  it.each([
    ['facebook', ['instagram_manage_messages'], 'Missing pages_messaging'],
    ['instagram', ['instagram_manage_messages'], 'Missing instagram_manage_comments'],
  ] as const)(
    'asks for a reconnect when the %s login lacks a permission',
    async (provider, scopes, reason) => {
      const { check } = await connected(`org-perm-lacks-${provider}`, provider, {
        login: { data: { is_valid: true, scopes } },
      });

      expect(await check()).toMatchObject({
        canPrivateReply: false,
        tokenValid: true,
        hasMessagingPermission: false,
        needsReconnect: true,
        reason,
      });
    },
  );

  it('counts a permission only for the pages the login ticked', async () => {
    const other = await connected('org-perm-other', 'facebook', { login: grantedFor('page-2') });

    expect(await other.check()).toMatchObject({
      canPrivateReply: false,
      reason: 'Missing pages_messaging',
    });

    vi.restoreAllMocks();

    const own = await connected('org-perm-own', 'facebook', { login: grantedFor('page-1') });

    expect(await own.check()).toMatchObject({ canPrivateReply: true });
  });

  it('asks for a reconnect when the person may not message for the page', async () => {
    const { check } = await connected('org-perm-task', 'facebook', { tasks: ['ADVERTISE'] });

    expect(await check()).toMatchObject({
      canPrivateReply: false,
      hasMessagingPermission: true,
      hasMessagingTask: false,
      needsReconnect: true,
      reason: 'Missing MESSAGING',
    });
  });

  it.each([
    ['expired', { data: { is_valid: false, error: { message: 'Session has expired' } } }],
    ['refused', () => metaRefusal(190, 463, 'Session has expired')],
  ])('asks for a reconnect when the token is %s', async (how, login) => {
    const { check } = await connected(`org-perm-${how}`, 'facebook', {
      login: typeof login === 'function' ? login() : login,
    });

    expect(await check()).toMatchObject({
      canPrivateReply: false,
      tokenValid: false,
      hasMessagingPermission: false,
      needsReconnect: true,
      reason: 'Session has expired',
    });
  });

  it('answers only members who see integrations, about their own organisation’s accounts', async () => {
    const { accountId } = await connected('org-perm-who', 'facebook');
    const others = Object.values(PERMISSIONS).filter((action) => !action.includes('.integration.'));

    await expect(
      clientAs('org-perm-who', others).integrations.meta.permissions({ accountId }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      clientAs('org-perm-stranger').integrations.meta.permissions({ accountId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

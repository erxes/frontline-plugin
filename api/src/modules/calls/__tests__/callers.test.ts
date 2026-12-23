import { describe, expect, it, vi } from 'vite-plus/test';
import { withOrg } from '#/db/client.ts';
import { customerLinks } from '#/db/inbox.ts';
import { fakePbx, fixture, pbxServer } from './pbx.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectPbx } = pbxServer();

describe('callers of PBX calls', () => {
  it('puts a call from a number linked to a customer core deleted on core’s customer for it', async () => {
    fakePbx();
    const { owner, post } = await connectPbx('org-call-gone');

    await withOrg('org-call-gone', (tx) =>
      tx.insert(customerLinks).values({
        orgId: 'org-call-gone',
        source: 'phone',
        externalId: '99112233',
        customerId: 'customer-deleted',
      }),
    );

    expect(await post('cdr', fixture('cdr-answered.json'))).toBe(200);
    expect((await owner.calls.list({})).calls).toMatchObject([
      { status: 'answered', customerId: 'customer-99112233' },
    ]);
    expect((await owner.conversations.list({})).conversations).toMatchObject([
      { customerId: 'customer-99112233', content: 'Incoming call from 99112233' },
    ]);
  });
});

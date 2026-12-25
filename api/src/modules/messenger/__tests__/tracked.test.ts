import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import { core } from './standIns.ts';
import { connect, coreEvent, messenger, setUp } from './visitors.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

/** A new visitor who sends `values`, and the id of the lead the messenger made for them. */
const leadWith = async (key: string, values: Record<string, unknown>) => {
  const { token } = await connect({ key, values });

  return { token, lead: `customer-${core.customers}` };
};

describe('tracked visitor data', () => {
  it("keeps a website's values under keys that are no core field, read as text, number and date", async () => {
    const { key, teammate } = await setUp('org-tr-a');

    core.updates.length = 0;

    const { lead } = await leadWith(key, {
      plan: 'pro',
      'Last order': '2026-12-01',
      score: '42',
      paid: 0,
      tags: ['vip', 'beta'],
      note: '',
    });

    // Core's field takes its value, and only it.
    expect(core.updates).toEqual([{ id: lead, values: { plan: 'pro' } }]);
    expect(
      await teammate.trackedValues.list({ recordType: 'customer', recordIds: [lead] }),
    ).toMatchObject([
      {
        key: 'Last order',
        value: '2026-12-01',
        stringValue: '2026-12-01',
        numberValue: null,
        dateValue: new Date('2026-12-01'),
      },
      { key: 'note', value: '', stringValue: null, numberValue: null, dateValue: null },
      { key: 'paid', value: 0, stringValue: '0', numberValue: 0, dateValue: null },
      { key: 'score', value: '42', stringValue: '42', numberValue: 42, dateValue: null },
      { key: 'tags', value: ['vip', 'beta'], stringValue: '["vip","beta"]', numberValue: null },
    ]);
  });

  it("changes a lead's values by key, clears one sent as null and keeps the rest", async () => {
    const { key, teammate } = await setUp('org-tr-b');
    const { token, lead } = await leadWith(key, { plan_name: 'Free', seats: 3, coupon: 'X1' });

    await connect({ key, token, values: { plan_name: 'Pro', coupon: null } });

    const rows = await teammate.trackedValues.list({ recordType: 'customer', recordIds: [lead] });

    expect(rows.map(({ key: name, value }) => [name, value])).toEqual([
      ['plan_name', 'Pro'],
      ['seats', 3],
    ]);
  });

  it('only fills what a signed-in customer has no value for, since her hash sits in the page', async () => {
    const { key, signed, teammate } = await setUp('org-tr-c');

    await connect({ key, identity: signed(), values: { tier: 'gold', since: '2020-01-01' } });
    await connect({ key, identity: signed(), values: { tier: 'free', since: null, ref: 'ad' } });

    const rows = await teammate.trackedValues.list({
      recordType: 'customer',
      recordIds: ['customer-ann'],
    });

    expect(rows.map(({ key: name, value }) => [name, value])).toEqual([
      ['ref', 'ad'],
      ['since', '2020-01-01'],
      ['tier', 'gold'],
    ]);
  });

  it("tracks a new company's other values and leaves an existing company's alone", async () => {
    const { key, teammate } = await setUp('org-tr-d');
    const company = { name: 'Nomad LLC', values: { industry: 'Retail', employees: '120' } };
    await connect({ key, company });

    const made = core.companies.find(({ primaryName }) => primaryName === 'Nomad LLC');

    expect(made).toMatchObject({ values: { industry: 'Retail' } });
    expect(core.links.at(-1)).toEqual({ id: `customer-${core.customers}`, companyId: made?.id });

    // Another visitor at the same company changes nothing of it.
    await connect({ key, company: { ...company, values: { employees: '5' } } });

    expect(
      await teammate.trackedValues.list({ recordType: 'company', recordIds: [made?.id ?? ''] }),
    ).toMatchObject([{ key: 'employees', value: '120', numberValue: 120 }]);
  });

  it("refuses too many values or one too long, and saves nothing of the visitor's", async () => {
    const { key } = await setUp('org-tr-e');
    const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`key${i}`, i]));

    expect((await messenger.post('/connect', { key, values: many })).status).toBe(400);
    expect(
      (await messenger.post('/connect', { key, values: { essay: 'x'.repeat(2001) } })).status,
    ).toBe(400);
    expect((await messenger.post('/connect', { key, values: { '': 1 } })).status).toBe(400);
  });

  it('moves a merged lead’s values to the kept customer, which keeps its own for a shared key', async () => {
    const { key, signed, teammate } = await setUp('org-tr-f');

    await connect({ key, identity: signed(), values: { tier: 'gold' } });

    const { lead } = await leadWith(key, { tier: 'free', ref: 'ad' });

    await coreEvent(
      'org-tr-f',
      'core.customer.merged',
      { mergedIds: [lead] },
      { subjectId: 'customer-ann' },
    );

    const rows = await teammate.trackedValues.list({
      recordType: 'customer',
      recordIds: ['customer-ann', lead],
    });

    expect(rows.map(({ recordId, key: name, value }) => [recordId, name, value])).toEqual([
      ['customer-ann', 'ref', 'ad'],
      ['customer-ann', 'tier', 'gold'],
    ]);
  });

  it("shows a customer's messenger visits, and none for one who never opened it", async () => {
    const { key, teammate } = await setUp('org-tr-h');
    const { lead } = await leadWith(key, {});

    const visitor = await teammate.trackedValues.visitor({ customerId: lead });

    expect(visitor).toMatchObject({ customerId: lead, sessionCount: 1 });
    expect(visitor?.lastSeenAt).toBeInstanceOf(Date);
    expect(await teammate.trackedValues.visitor({ customerId: 'customer-none' })).toBeNull();
    expect(await clientAs('org-tr-other').trackedValues.visitor({ customerId: lead })).toBeNull();
  });

  it('shows the values to members of their own organisation who read the inbox', async () => {
    const { key } = await setUp('org-tr-g');
    const { lead } = await leadWith(key, { campaign: 'winter' });
    const input = { recordType: 'customer' as const, recordIds: [lead] };

    expect(await clientAs('org-tr-other').trackedValues.list(input)).toEqual([]);
    await expect(
      clientAs('org-tr-g', [PERMISSIONS.channelView], 'no-inbox').trackedValues.list(input),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

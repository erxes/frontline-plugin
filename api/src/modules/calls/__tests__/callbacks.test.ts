import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import { runQueued } from '../../integrations/__tests__/fakes.ts';
import { fakePbx, fixture, PBX, pbxServer } from './pbx.ts';

const phones = (rows: { customerPhone: string }[]) => rows.map((row) => row.customerPhone);

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectPbx } = pbxServer();

type Post = (kind: string, body: string) => Promise<number>;

/** A call that rings at `at` and ends as the PBX says: unanswered, or talked on. */
const ring = async (
  post: Post,
  {
    id,
    phone,
    at,
    direction = 'incoming',
    talked = false,
    queue,
  }: {
    id: string;
    phone: string;
    at: string;
    direction?: 'incoming' | 'outgoing';
    talked?: boolean;
    queue?: string;
  },
) => {
  const ends = { uniqueid: id, callType: direction, queueName: queue };
  const party = direction === 'incoming' ? { callerIdNum: phone } : { calleeIdNum: phone };

  expect(
    await post('event', JSON.stringify({ type: 'ringing', ...ends, ...party, startedAt: at })),
  ).toBe(200);

  if (talked)
    expect(
      await post(
        'event',
        JSON.stringify({ type: 'answered', ...ends, ...party, extension: '1002' }),
      ),
    ).toBe(200);

  expect(await post('event', JSON.stringify({ type: 'hangup', ...ends, ...party }))).toBe(200);
};

describe('callbacks', () => {
  it('counts simultaneous misses in the order shown in call history', async () => {
    fakePbx();
    const { owner, post } = await connectPbx('org-callback-ties');
    const caller = { phone: '88001122', at: '2026-11-15 09:00:00' };
    await ring(post, { ...caller, id: 'tie.1' });
    await ring(post, { ...caller, id: 'tie.2' });

    const { calls } = await owner.calls.list({});
    const { conversations } = await owner.conversations.list({});
    const counts = new Map(conversations.map((row) => [row.id, row.missedCallCount]));
    expect(calls.map((call) => counts.get(call.conversationId))).toEqual([2, 1]);
  });

  it('retains the channel history and recordings while disconnect revokes the line', async () => {
    fakePbx();
    const orgId = 'org-retained';
    const { owner, account, post } = await connectPbx(orgId);
    const accountId = account.id;
    const [integration] = await owner.integrations.list({});
    const members = { id: integration?.channelId ?? '', userIds: ['user-saraa'] };
    await owner.channels.addMembers(members);
    const saraa = clientAs(orgId, [PERMISSIONS.callView], 'user-saraa');
    const queues = [{ queue: '6500', name: 'Sales' }];
    await owner.integrations.call.saveSettings({
      ...PBX,
      accountId,
      queues,
      operators: [{ userId: 'user-saraa', extension: '1002', sipPassword: 'sip-password' }],
    });
    const settings = await owner.integrations.call.settings({ accountId });
    expect(await saraa.calls.phone.lines({})).toHaveLength(1);
    await ring(post, { id: 'miss', phone: '88112233', at: '2026-11-15 09:00:00', queue: '6500' });
    expect(await post('cdr', fixture('cdr-answered.json'))).toBe(200);
    await runQueued();

    const range = {
      from: new Date('2026-11-14'),
      to: new Date('2026-11-17'),
      timeZone: PBX.timeZone,
    };

    const history = await saraa.calls.list({});
    const callbacks = await saraa.calls.callbacks.list({});
    const report = await saraa.reports.calls(range);
    const recorded = history.calls.find((row) => row.recording);
    const id = recorded?.id ?? '';
    expect(recorded?.recording?.name).toContain('.wav');
    expect(callbacks.totalCount).toBe(1);
    expect(report.total).toBe(2);

    await owner.integrations.accounts.remove({ ids: [accountId] });
    await owner.integrations.accounts.remove({ ids: [accountId] });
    expect(await post('cdr', fixture('cdr-answered.json'))).toBe(404);
    await expect(owner.integrations.accounts.repair({ id: accountId })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(owner.integrations.call.settings({ accountId })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await saraa.calls.phone.lines({})).toEqual([]);
    expect(await saraa.calls.agents.mine({})).toEqual([]);
    expect(await saraa.calls.queues.list({})).toEqual([]);
    expect(await saraa.calls.list({})).toEqual(history);
    expect(await saraa.calls.callbacks.list({})).toEqual(callbacks);
    expect(await saraa.reports.calls(range)).toEqual(report);
    expect(await saraa.calls.get({ id })).toEqual(recorded);
    await owner.channels.removeMembers(members);
    expect((await saraa.calls.list({})).totalCount).toBe(0);
    expect((await saraa.calls.callbacks.list({})).totalCount).toBe(0);
    expect((await saraa.reports.calls(range)).total).toBe(0);
    await expect(saraa.calls.get({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(saraa.calls.setTags({ id, tagIds: [] })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    const reconnect = () => owner.integrations.call.connect({ ...PBX, queues });
    expect((await reconnect()).id).toBe(accountId);
    expect((await reconnect()).id).toBe(accountId);
    const reconnected = await owner.integrations.call.settings({ accountId });
    expect(reconnected.webhookUrl).not.toBe(settings.webhookUrl);
    expect(reconnected.operators).toMatchObject([
      { id: settings.operators[0]?.id, hasSipPassword: false },
    ]);
    expect(reconnected.queues).toEqual(settings.queues);
    expect(await owner.calls.list({})).toEqual(history);
    expect(await owner.calls.callbacks.list({})).toEqual(callbacks);
    expect(await owner.reports.calls(range)).toEqual(report);
    await expect(saraa.calls.setTags({ id, tagIds: [] })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(saraa.calls.get({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await post('cdr', fixture('cdr-answered.json'))).toBe(404);
  });

  it('lists each caller nobody has talked to since, and drops them once someone does', async () => {
    fakePbx();
    const { owner, post } = await connectPbx('org-callback-a');

    await ring(post, { id: 'a.1', phone: '88001122', at: '2026-11-15 09:00:00' });
    await ring(post, { id: 'a.2', phone: '88001122', at: '2026-11-15 09:20:00' });
    await ring(post, { id: 'b.1', phone: '99001100', at: '2026-11-15 09:10:00' });
    // Answered: nothing to call back.
    await ring(post, { id: 'c.1', phone: '95550000', at: '2026-11-15 09:30:00', talked: true });

    const first = await owner.calls.callbacks.list({});

    expect((await owner.conversations.list({})).conversations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ externalId: 'a.2', callStatus: 'missed', missedCallCount: 2 }),
        expect.objectContaining({ externalId: 'a.1', callStatus: 'missed', missedCallCount: 1 }),
      ]),
    );

    // One row a caller, by their latest call, with how often they rang: most tries first.
    expect(first.totalCount).toBe(2);
    expect(first.calls).toMatchObject([
      { customerPhone: '88001122', callKey: 'a.2', missedCount: 2 },
      { customerPhone: '99001100', callKey: 'b.1', missedCount: 1 },
    ]);
    expect((await owner.calls.callbacks.list({ search: '9900' })).calls).toMatchObject([
      { customerPhone: '99001100' },
    ]);

    // A member calls 88001122 back and they pick up.
    await ring(post, {
      id: 'd.1',
      phone: '88001122',
      at: '2026-11-15 10:00:00',
      direction: 'outgoing',
      talked: true,
    });

    expect((await owner.calls.callbacks.list({})).calls).toMatchObject([
      { customerPhone: '99001100' },
    ]);

    // Rang again after the talk: a new callback that counts only the new miss.
    await ring(post, { id: 'e.1', phone: '88001122', at: '2026-11-15 11:00:00' });

    expect((await owner.conversations.list({})).conversations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          externalId: 'd.1',
          callDirection: 'outgoing',
          callStatus: 'answered',
          missedCallCount: null,
        }),
        expect.objectContaining({ externalId: 'e.1', missedCallCount: 1 }),
      ]),
    );

    expect((await owner.calls.callbacks.list({})).calls).toMatchObject([
      // One try each: 99001100 has waited since 09:10, 88001122 only since 11:00.
      { customerPhone: '99001100' },
      { customerPhone: '88001122', callKey: 'e.1', missedCount: 1 },
    ]);
  });

  it("filters by the queue of each caller's latest missed call, the one the row shows", async () => {
    fakePbx();
    const { owner, post } = await connectPbx('org-callback-q');

    // 88001122 rang Sales, then Support; 99001100 rang Sales; 95550000 rang no queue.
    await ring(post, { id: 'q.1', phone: '88001122', at: '2026-11-15 09:00:00', queue: '6500' });
    await ring(post, { id: 'q.2', phone: '99001100', at: '2026-11-15 09:10:00', queue: '6500' });
    await ring(post, { id: 'q.3', phone: '88001122', at: '2026-11-15 09:20:00', queue: '6523' });
    await ring(post, { id: 'q.4', phone: '95550000', at: '2026-11-15 09:30:00' });

    const inQueues = (op: string, value?: string[]) =>
      owner.calls.callbacks.list({
        filter: JSON.stringify({ match: 'all', rules: [{ path: 'subject.queue', op, value }] }),
      });

    // 88001122's latest miss was in Support: Sales doesn't list them by their earlier miss.
    expect(await inQueues('in', ['6500'])).toMatchObject({
      totalCount: 1,
      calls: [{ customerPhone: '99001100', queue: '6500' }],
    });
    expect(await inQueues('in', ['6523'])).toMatchObject({
      totalCount: 1,
      calls: [{ customerPhone: '88001122', callKey: 'q.3', queue: '6523', missedCount: 2 }],
    });
    expect(await inQueues('not_exists')).toMatchObject({
      totalCount: 1,
      calls: [{ customerPhone: '95550000', queue: null }],
    });

    // The filter keeps to the callers' latest calls with any other rule beside it.
    const caller = (phone: string) =>
      owner.calls.callbacks.list({
        filter: JSON.stringify({
          match: 'all',
          rules: [{ path: 'subject.customerPhone', op: 'eq', value: phone }],
        }),
      });

    expect((await caller('88001122')).calls).toMatchObject([{ callKey: 'q.3', missedCount: 2 }]);
  });

  it('lists repeat callers first, then the longest wait, until a callback reaches them', async () => {
    fakePbx();
    const { owner, post } = await connectPbx('org-callback-work');

    await ring(post, { id: 'w.1', phone: '88000001', at: '2026-11-15 09:00:00' });
    await ring(post, { id: 'w.2', phone: '88000002', at: '2026-11-15 08:30:00' });
    await ring(post, { id: 'w.3', phone: '88000003', at: '2026-11-15 09:10:00' });
    await ring(post, { id: 'w.4', phone: '88000003', at: '2026-11-15 09:20:00' });

    const first = await owner.calls.callbacks.list({});

    // Two tries beat one; between single tries, who rang first has waited longest.
    expect(first.calls).toMatchObject([
      { customerPhone: '88000003', callKey: 'w.4', missedCount: 2 },
      { customerPhone: '88000002', missedCount: 1 },
      { customerPhone: '88000001', missedCount: 1 },
    ]);
    expect(first.calls[0]?.waitingSince).toEqual(new Date('2026-11-15T01:10:00Z'));

    const page = await owner.calls.callbacks.list({ limit: 2 });
    const rest = await owner.calls.callbacks.list({ limit: 2, cursor: page.nextCursor ?? '' });

    expect(phones([...page.calls, ...rest.calls])).toEqual(phones(first.calls));
    expect(rest.nextCursor).toBeNull();
    await expect(owner.calls.callbacks.list({ cursor: 'nonsense' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    // Nobody picked up the callback: the caller stays, with what came of it.
    const id = first.calls[0]?.id ?? '';
    await owner.calls.callbacks.setOutcome({ id, outcome: 'no_answer' });

    expect((await owner.calls.callbacks.list({})).calls[0]).toMatchObject({
      customerPhone: '88000003',
      callbackOutcome: 'no_answer',
    });
    expect((await owner.calls.callbacks.list({})).calls[0]?.callbackBy).toBeTruthy();

    // Reached them: off the list, until they ring unreached again.
    await owner.calls.callbacks.setOutcome({ id, outcome: 'reached' });
    expect(phones((await owner.calls.callbacks.list({})).calls)).toEqual(['88000002', '88000001']);

    await ring(post, { id: 'w.5', phone: '88000003', at: '2026-11-15 11:00:00' });
    expect((await owner.calls.callbacks.list({})).calls[0]).toMatchObject({
      callKey: 'w.5',
      callbackOutcome: null,
    });

    // Another organisation's member, and an answered call, take no outcome.
    await expect(
      clientAs('org-callback-other').calls.callbacks.setOutcome({ id, outcome: 'booked' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await ring(post, { id: 'w.6', phone: '88000009', at: '2026-11-15 11:10:00', talked: true });
    const talked = (await owner.calls.list({})).calls.find((row) => row.callKey === 'w.6');
    await expect(
      owner.calls.callbacks.setOutcome({ id: talked?.id ?? '', outcome: 'reached' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it("shows only the caller's channels' callbacks, and none to another organisation", async () => {
    fakePbx();
    const { post } = await connectPbx('org-callback-b');

    await ring(post, { id: 'f.1', phone: '88001122', at: '2026-11-15 09:00:00' });

    // In no channel of the line.
    expect(
      (
        await clientAs('org-callback-b', [PERMISSIONS.callView], 'user-other').calls.callbacks.list(
          {},
        )
      ).calls,
    ).toEqual([]);
    expect((await clientAs('org-callback-other').calls.callbacks.list({})).calls).toEqual([]);
  });
});

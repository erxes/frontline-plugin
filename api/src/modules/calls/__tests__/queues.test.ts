import { describe, expect, it, onTestFinished, vi } from 'vite-plus/test';
import { JOBS } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import { runJob } from '../../integrations/__tests__/fakes.ts';
import { fakePbx, fixture, pbxClock, pbxServer } from './pbx.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectPbx } = pbxServer();

describe('call queues', () => {
  it("shows a queue's counters and live board to its operators, and pauses an agent", async () => {
    const actions = fakePbx();
    const { post } = await connectPbx('org-call-d');

    const saraa = clientAs('org-call-d', [PERMISSIONS.callView], 'user-saraa');
    expect(await post('queue-stats', JSON.stringify({ queue: '6500', total_calls: 12 }))).toBe(200);
    expect(await saraa.calls.queues.list({})).toMatchObject([{ totalCalls: 12 }]);
    expect(
      await post('queue-stats', JSON.stringify({ queues: { queue: '6500', total_calls: 13 } })),
    ).toBe(200);
    expect(await saraa.calls.queues.list({})).toMatchObject([{ totalCalls: 13 }]);
    expect(await post('queue-stats', fixture('queue-stats.json'))).toBe(200);
    expect(await post('queue-live', fixture('queue-live.json'))).toBe(200);
    const queues = await saraa.calls.queues.list({});

    // 6599 is no queue the admin added.
    expect(queues).toMatchObject([
      {
        queue: '6500',
        name: 'Sales',
        totalCalls: 40,
        answeredCalls: 34,
        avgWait: 14.5,
        slaRate: 82.5,
      },
    ]);

    const queue = await saraa.calls.queues.get({ id: queues[0]?.id ?? '' });

    expect(queue.live?.agents).toHaveLength(2);
    expect(queue.live?.agents[0]).toMatchObject({ extension: '1001', pausedAt: null });
    expect(queue.live?.agents[1]).toMatchObject({
      extension: '1002',
      name: 'Saraa Dorj',
      status: 'InUse',
      pausedAt: '2026-11-14 09:12:00',
    });
    expect(queue.live?.waiting).toEqual([{ callerId: '88001122', channel: 'PJSIP/trunk-0001' }]);

    // Someone who answers no PBX sees none of its queues.
    expect(
      await clientAs('org-call-d', [PERMISSIONS.callView], 'user-other').calls.queues.list({}),
    ).toEqual([]);

    // The live board says 1002 is on a call, so Saraa takes queue calls, with her day so far; her
    // pausetime is only when she last paused.
    const [mine] = await saraa.calls.agents.mine({});

    expect(mine).toMatchObject({
      extension: '1002',
      status: 'available',
      answered: 9,
      abandoned: 0,
      talkSeconds: 2400,
    });
    expect(mine?.heardAt).toBeInstanceOf(Date);

    // Paused on her desk phone: the next board says so, and frontline follows.
    const deskPause = fixture('queue-live.json').replace('"InUse"', '"Paused"');

    expect(await post('queue-live', deskPause)).toBe(200);
    expect(await saraa.calls.agents.mine({})).toMatchObject([{ status: 'paused' }]);

    expect(
      await post(
        'queue-stats',
        JSON.stringify([{ queue: '6500', total_calls: '0', sla_rate: '' }]),
      ),
    ).toBe(200);
    expect(await saraa.calls.queues.list({})).toMatchObject([
      { totalCalls: 0, answeredCalls: null, slaRate: null },
    ]);
    expect(await post('queue-stats', JSON.stringify([{ queue: '6500', slaRate: 0 }]))).toBe(200);
    expect(await saraa.calls.queues.list({})).toMatchObject([{ totalCalls: null, slaRate: 0 }]);

    const partial = { member_extension: '1002', abandon: 0 };
    const board = JSON.stringify({ queue: '6500', state: { agents: [partial] } });

    expect(await post('queue-live', board)).toBe(200);
    expect(await saraa.calls.agents.mine({})).toMatchObject([
      { answered: null, abandoned: 0, talkSeconds: null },
    ]);

    const paused = await saraa.calls.agents.setStatus({
      accountId: mine?.accountId ?? '',
      status: 'paused',
    });

    expect(paused.status).toBe('paused');
    expect(actions.at(-1)).toMatchObject({
      action: 'pauseUnpauseQueueAgent',
      operatetype: 'pause',
      interface: '1002',
    });

    await expect(
      clientAs('org-call-d', [PERMISSIONS.callView], 'user-other').calls.agents.setStatus({
        accountId: mine?.accountId ?? '',
        status: 'paused',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('logs each status change with its reason, and keeps a pause while the phone is away', async () => {
    fakePbx();
    const orgId = 'org-call-history';
    const { post } = await connectPbx(orgId);
    expect(await post('queue-live', fixture('queue-live.json'))).toBe(200);

    const saraa = clientAs(orgId, [PERMISSIONS.callView], 'user-saraa');
    const [mine] = await saraa.calls.agents.mine({});
    const accountId = mine?.accountId ?? '';

    expect(mine).toMatchObject({ status: 'available', cause: 'pbx', reason: null });
    expect(mine?.since).toBeInstanceOf(Date);

    await saraa.calls.agents.setStatus({ accountId, status: 'paused', reason: 'Lunch' });
    expect(await saraa.calls.agents.mine({})).toMatchObject([
      { status: 'paused', cause: 'member', reason: 'Lunch' },
    ]);

    // Her phone signs off: the board calls her unavailable, and the PBX keeps her pause.
    const away = fixture('queue-live.json').replace('"InUse"', '"Unavailable"');
    expect(await post('queue-live', away)).toBe(200);
    expect(await saraa.calls.agents.mine({})).toMatchObject([
      { status: 'paused', reason: 'Lunch' },
    ]);

    await saraa.calls.agents.setStatus({ accountId, status: 'available', reason: 'ignored' });

    const [queue] = await saraa.calls.queues.list({});
    const { history } = await saraa.calls.queues.get({ id: queue?.id ?? '' });

    expect(
      history
        .filter((change) => change.extension === '1002')
        .map(({ status, cause, reason, userId }) => [status, cause, reason, userId]),
    ).toEqual([
      ['available', 'member', null, 'user-saraa'],
      ['paused', 'member', 'Lunch', 'user-saraa'],
      ['available', 'pbx', null, 'user-saraa'],
    ]);
  });

  it('pauses an operator whose softphone went quiet, or whom two queue calls rang out on', async () => {
    const actions = fakePbx();
    const orgId = 'org-call-watch';
    const { post } = await connectPbx(orgId);
    expect(await post('queue-live', fixture('queue-live.json'))).toBe(200);

    const bold = clientAs(orgId, [PERMISSIONS.callView], 'user-bold');
    const saraa = clientAs(orgId, [PERMISSIONS.callView], 'user-saraa');
    const accountId = (await bold.calls.agents.mine({}))[0]?.accountId ?? '';
    const watch = () => runJob({ orgId, name: JOBS.operatorWatch.name, payload: {} });

    // Saraa's softphone last checked in 3 minutes ago; Bold's just now.
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(Date.now() - 3 * 60_000);
    expect(await saraa.calls.agents.heartbeat({ accountId })).toEqual({ seen: true });
    vi.useRealTimers();
    await bold.calls.agents.heartbeat({ accountId });
    await watch();

    expect(await saraa.calls.agents.mine({})).toMatchObject([
      { status: 'paused', cause: 'offline' },
    ]);
    expect(await bold.calls.agents.mine({})).toMatchObject([{ status: 'available' }]);
    expect(actions.at(-1)).toMatchObject({
      action: 'pauseUnpauseQueueAgent',
      operatetype: 'pause',
      interface: '1002',
    });

    /** A queue call that rang Bold's 1001 for 20 seconds, `minutes` ago, and nobody took. */
    const ringOut = (id: string, minutes: number) => {
      const start = new Date(Date.now() - minutes * 60_000);

      return post(
        'cdr',
        JSON.stringify({
          ...JSON.parse(fixture('cdr-noanswer.json')),
          AcctId: id,
          uniqueid: id,
          linkedid: id,
          start: pbxClock(start),
          end: pbxClock(new Date(start.getTime() + 20_000)),
        }),
      );
    };

    expect(await ringOut('ring.1', 10)).toBe(200);
    await watch();
    expect(await bold.calls.agents.mine({})).toMatchObject([{ status: 'available' }]);

    expect(await ringOut('ring.2', 5)).toBe(200);
    await watch();
    expect(await bold.calls.agents.mine({})).toMatchObject([
      { status: 'paused', cause: 'no_answer' },
    ]);

    // He resumes: the calls that rang out before no longer count.
    await bold.calls.agents.setStatus({ accountId, status: 'available' });
    await watch();
    expect(await bold.calls.agents.mine({})).toMatchObject([
      { status: 'available', cause: 'member' },
    ]);
  });
});

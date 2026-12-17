import pLimit from 'p-limit';
import { describe, expect, it, vi } from 'vite-plus/test';
import { Cdr } from '../../integrations/providers/call/cdr.ts';
import { runJob, runQueued } from '../../integrations/__tests__/fakes.ts';
import { fakePbx, fixture, PBX, pbxServer } from './pbx.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectPbx } = pbxServer();

describe('PBX recordings', () => {
  it.each([
    ['mobile', 74],
    ['carrier', null],
    ['simultaneous', null],
    ['transfer', 89],
    ['callback', null],
  ] as const)('records %s once', async (name, durationSec) => {
    fakePbx();
    const { owner, post } = await connectPbx('org-legs-' + name);
    const legs = Cdr.array().parse(JSON.parse(fixture(name + '.json')));
    const serial = pLimit(1);
    await Promise.all(
      legs.map((leg) =>
        serial(async () => {
          expect(await post('cdr', JSON.stringify(leg))).toBe(200);
        }),
      ),
    );
    const { calls } = await owner.calls.list({});
    expect(calls).toMatchObject([
      {
        ...(name === 'transfer'
          ? {
              startedAt: new Date('2026-12-16T02:05:18Z'),
              answeredAt: new Date('2026-12-16T02:05:31Z'),
            }
          : {}),
        customerPhone: '99112233',
        status: durationSec ? 'answered' : 'missed',
        answeredBy: durationSec ? 'user-saraa' : null,
        durationSec,
        direction: name === 'callback' ? 'outgoing' : 'incoming',
      },
    ]);
    expect((await owner.conversations.list({})).conversations).toHaveLength(1);
    await runQueued();
  });
  it('closes a stale ring only until its CDR arrives', async () => {
    fakePbx();
    const orgId = 'org-stale-ring';
    const { owner, post } = await connectPbx(orgId);
    expect(
      await post(
        'event',
        JSON.stringify({
          uniqueid: '1763170000.10',
          callerIdNum: '99112233',
          startedAt: '2020-01-01 10:00:00',
          type: 'ringing',
        }),
      ),
    ).toBe(200);
    await runJob({ orgId, name: 'calls.stale', payload: {} });
    expect((await owner.calls.list({})).calls).toMatchObject([{ status: 'missed' }]);
    expect(await post('cdr', fixture('cdr-answered.json'))).toBe(200);
    expect((await owner.calls.list({})).calls).toMatchObject([
      { status: 'answered', durationSec: 180 },
    ]);
    await runQueued();
  });

  it('keeps an early forward off the hospital number until its Dial arrives', async () => {
    fakePbx();
    const { owner, post } = await connectPbx('org-early-forward');
    const [queue, dial, mobile] = Cdr.array().parse(JSON.parse(fixture('mobile.json')));
    expect(await post('cdr', JSON.stringify(mobile))).toBe(200);
    expect((await owner.calls.list({})).calls).toHaveLength(0);
    expect(await post('cdr', JSON.stringify(queue))).toBe(200);
    expect(await post('cdr', JSON.stringify(dial))).toBe(200);
    await runQueued();
    expect((await owner.calls.list({})).calls).toMatchObject([
      { customerPhone: '99112233', durationSec: 74 },
    ]);
    await runQueued();
  });

  it('copies only the voicemail named by the exact CDR entry', async () => {
    const actions = fakePbx({
      answers: {
        getRecordInfosByCall: {
          recordfiles: 'voicemail/default/1001/INBOX/msg0002.wav',
        },
      },
    });

    const { owner, post } = await connectPbx('org-voicemail');

    const cdr = {
      ...Cdr.parse(JSON.parse(fixture('cdr-answered.json'))),
      action_type: 'VM[1001]',
      lastapp: 'VoiceMail',
      recordfiles: '',
    };

    expect(await post('cdr', JSON.stringify(cdr))).toBe(200);
    await runQueued();
    expect(actions).toContainEqual(
      expect.objectContaining({ action: 'getRecordInfosByCall', id: cdr.AcctId }),
    );
    expect(actions).toContainEqual(
      expect.objectContaining({
        action: 'recapi',
        filedir: 'voicemail/default/1001/INBOX',
        filename: 'msg0002.wav',
      }),
    );
    expect((await owner.calls.callbacks.list({})).calls[0]).toMatchObject({
      status: 'voicemail',
      recording: { name: 'msg0002.wav' },
    });
  });

  it('leaves voicemail without a file alone until the PBX identifies its recording', async () => {
    const info = { recordfiles: '' };
    const actions = fakePbx({ answers: { getRecordInfosByCall: info } });
    const { owner, post } = await connectPbx('org-voicemail-late');

    const cdr = {
      ...Cdr.parse(JSON.parse(fixture('cdr-answered.json'))),
      action_type: 'VM[1001]',
      lastapp: 'VoiceMail',
      recordfiles: '',
    };

    expect(await post('cdr', JSON.stringify(cdr))).toBe(200);
    await runQueued();
    const [call] = (await owner.calls.callbacks.list({})).calls;
    expect(call?.recording).toBeNull();
    expect(actions.some(({ action }) => action === 'recapi')).toBe(false);
    info.recordfiles = 'voicemail/default/1001/INBOX/msg0003.wav';
    await owner.calls.fetchRecording({ id: call?.id ?? '' });
    await runQueued();
    expect((await owner.calls.list({})).calls[0]?.recording?.name).toBe('msg0003.wav');
  });

  it('asks the PBX for a recording its CDR did not name yet', async () => {
    const actions = fakePbx({ answers: { getRecordInfosByCall: { recordfiles: 'later.wav@' } } });
    const { owner, post } = await connectPbx('org-call-late-recording');
    const cdr = { ...Cdr.parse(JSON.parse(fixture('cdr-answered.json'))), recordfiles: '' };

    expect(await post('cdr', JSON.stringify(cdr))).toBe(200);
    await runQueued();

    expect(actions.filter(({ action }) => action === 'recapi').at(-1)).toMatchObject({
      filedir: 'queue',
      filename: 'later.wav',
    });
    expect((await owner.calls.list({})).calls[0]?.recording).toMatchObject({ name: 'later.wav' });
  });

  it('knows an operator listed on another account of the same PBX', async () => {
    fakePbx();
    const { owner, post } = await connectPbx('org-call-peer');

    const peer = await owner.integrations.call.connect({
      ...PBX,
      srcTrunk: 'other',
      operators: [{ userId: 'user-tuya', extension: '1003' }],
    });

    const channel = await owner.channels.create({ name: 'Other line' });

    const integration = await owner.integrations.create({
      channelId: channel.id,
      kind: 'call',
      name: 'Other line',
      config: { accountId: peer.id },
    });

    const cdr = {
      ...Cdr.parse(JSON.parse(fixture('cdr-answered.json'))),
      action_type: 'DIAL',
      lastapp: 'Dial',
      dstanswer: '1003',
      dstchannel_ext: '1003',
    };

    expect(await post('cdr', JSON.stringify(cdr))).toBe(200);
    expect((await owner.calls.list({})).calls[0]).toMatchObject({
      extension: '1003',
      answeredBy: 'user-tuya',
    });
    expect((await owner.conversations.list({})).conversations).toMatchObject([
      { channelId: integration.channelId },
    ]);
  });
});

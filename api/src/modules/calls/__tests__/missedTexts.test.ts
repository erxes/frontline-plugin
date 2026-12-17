import { describe, expect, it, vi } from 'vite-plus/test';
import { JOBS } from '#/core.ts';
import { runJob } from '../../integrations/__tests__/fakes.ts';
import { asked } from '../../integrations/__tests__/standIns.ts';
import { fakePbx, PBX, pbxClock, pbxServer } from './pbx.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectPbx } = pbxServer();

const minutesAgo = (minutes: number) => pbxClock(new Date(Date.now() - minutes * 60_000));

describe('missed-call texts', () => {
  it('texts an unreached caller once a day when the line has a missed-call text', async () => {
    fakePbx();
    const orgId = 'org-missed-text';
    const { owner, account, post } = await connectPbx(orgId);
    const texts = () => asked.texts.filter((text) => text.orgId === orgId);
    const send = () => runJob({ orgId, name: JOBS.missedTexts.name, payload: {} });

    /** A call from `phone` that rang 6 minutes before it ended, `endedAgo` minutes ago. */
    const miss = async (id: string, phone: string, endedAgo: number, talked = false) => {
      const ends = { uniqueid: id, callType: 'incoming', callerIdNum: phone };
      const startedAt = minutesAgo(endedAgo + 6);
      await post('event', JSON.stringify({ type: 'ringing', ...ends, startedAt }));

      if (talked)
        await post('event', JSON.stringify({ type: 'answered', ...ends, extension: '1002' }));

      const endedAt = minutesAgo(endedAgo);
      await post('event', JSON.stringify({ type: 'hangup', ...ends, endedAt }));
    };

    // Off by default.
    await miss('t.1', '88001100', 5);
    await send();
    expect(texts()).toEqual([]);

    const text = 'Sorry we missed your call. We will call you back.';
    await owner.integrations.call.saveSettings({
      accountId: account.id,
      ...PBX,
      queues: [{ queue: '6500', name: 'Sales' }],
      operators: [
        { userId: 'user-bold', extension: '1001' },
        { userId: 'user-saraa', extension: '1002' },
      ],
      missedText: text,
    });

    // 88002200 got through after missing; 88003300's call ended under a minute ago.
    await miss('t.2', '88002200', 10);
    await miss('t.3', '88002200', 2, true);
    await miss('t.4', '88003300', 0);
    await send();
    expect(texts()).toEqual([{ orgId, to: ['88001100'], text }]);

    // Rang unreached again the same day: no second text.
    await miss('t.5', '88001100', 2);
    await send();
    expect(texts()).toHaveLength(1);

    // Connecting the PBX again keeps the text.
    await owner.integrations.call.connect(PBX);
    expect(
      (await owner.integrations.call.settings({ accountId: account.id })).account.config,
    ).toMatchObject({ missedText: text });
  });
});

import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import { fakePbx, fixture, PBX, pbxServer } from './pbx.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectPbx } = pbxServer();

describe('call tags', () => {
  it("tags a call's conversation, filters by its tags, and drops a deleted tag", async () => {
    fakePbx();
    const { owner, post } = await connectPbx('org-call-t');

    expect(await post('cdr', fixture('cdr-answered.json'))).toBe(200);

    const [call] = (await owner.calls.list({})).calls;
    const id = call?.id ?? '';
    const sale = await owner.tags.create({ type: 'conversation', name: 'Sale' });
    const complaint = await owner.tags.create({ type: 'conversation', name: 'Complaint' });
    const ticketTag = await owner.tags.create({ type: 'ticket', name: 'Sale' });

    expect(call?.tagIds).toEqual([]);
    await expect(owner.calls.setTags({ id, tagIds: [ticketTag.id] })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(
      owner.calls.setTags({ id, tagIds: [sale.id, complaint.id, sale.id] }),
    ).resolves.toMatchObject({ tagIds: [sale.id, complaint.id].toSorted() });
    // The call's tags are its conversation's, both ways.
    expect((await owner.conversations.get({ id: call?.conversationId ?? '' })).tagIds).toEqual(
      [sale.id, complaint.id].toSorted(),
    );
    await owner.conversations.setTags({ ids: [call?.conversationId ?? ''], tagIds: [sale.id] });
    expect((await owner.calls.get({ id })).tagIds).toEqual([sale.id]);

    const tagged = (tagId: string) =>
      owner.calls.list({
        filter: JSON.stringify({
          match: 'all',
          rules: [{ path: 'subject.tagIds', op: 'in', value: [tagId] }],
        }),
      });

    expect((await tagged(sale.id)).totalCount).toBe(1);

    await owner.tags.remove({ ids: [sale.id] });

    expect((await tagged(sale.id)).totalCount).toBe(0);
    expect((await owner.calls.get({ id })).tagIds).toEqual([]);
    await expect(clientAs('org-call-b').calls.setTags({ id, tagIds: [] })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it("lets the operator on a call tag it from their phone, in no channel of the call's", async () => {
    fakePbx();
    const { owner, account, post } = await connectPbx('org-call-u');

    await owner.integrations.call.saveSettings({
      accountId: account.id,
      ...PBX,
      queues: [],
      operators: [{ userId: 'user-saraa', extension: '1002', sipPassword: 'sip-1002' }],
    });

    const sale = await owner.tags.create({ type: 'conversation', name: 'Sale' });
    const live = { uniqueid: '1763173333.8', callType: 'incoming', callerIdNum: '88003344' };

    expect(await post('event', JSON.stringify({ ...live, type: 'ringing' }))).toBe(200);
    expect(
      await post('event', JSON.stringify({ ...live, type: 'answered', extension: '1002' })),
    ).toBe(200);

    const saraa = clientAs('org-call-u', [PERMISSIONS.callView], 'user-saraa');
    const current = await saraa.calls.phone.current({ accountId: account.id });

    expect(current).toMatchObject({ customerPhone: '88003344', tagIds: [] });
    // Saraa is in no channel, so the history shows her nothing; her phone's call is hers to tag.
    expect((await saraa.calls.list({})).totalCount).toBe(0);
    await expect(
      saraa.calls.setTags({ id: current?.id ?? '', tagIds: [sale.id] }),
    ).resolves.toMatchObject({ tagIds: [sale.id] });
    expect(await saraa.calls.phone.current({ accountId: account.id })).toMatchObject({
      tagIds: [sale.id],
    });

    // Another member with no channel and no extension is told of no such call.
    await expect(
      clientAs('org-call-u', [PERMISSIONS.callView], 'user-bold').calls.setTags({
        id: current?.id ?? '',
        tagIds: [],
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

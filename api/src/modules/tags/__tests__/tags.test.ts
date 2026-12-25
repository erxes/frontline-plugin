import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';

import { setUp, conversation } from '#/test/reports.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('#/test/coreUnits.ts')).unitsStandIn(await importOriginal()),
);

describe('tags', () => {
  it.each(['ticket', 'conversation'] as const)(
    'changes one %s tag across mixed records, retries and races',
    async (type) => {
      const orgId = 'org-tags-' + type;
      const { owner, ours, teammate, inOurs } = await setUp(orgId);
      const pipeline = await owner.pipelines.create({ channelId: ours.id, name: 'Support' });
      const api = type === 'ticket' ? teammate.tickets : teammate.conversations;

      const make = async (name: string) => {
        const tag = await owner.tags.create({ type, name });

        const id =
          type === 'ticket'
            ? (await owner.tickets.create({ pipelineId: pipeline.id, name, tagIds: [tag.id] })).id
            : await conversation(orgId, inOurs, { createdAt: new Date() });

        if (type === 'conversation')
          await owner.conversations.setTags({ ids: [id], tagIds: [tag.id] });

        return { id, initial: tag.id };
      };

      const rows = [await make('A'), await make('B')];
      const ids = rows.map((row) => row.id);
      const c = await owner.tags.create({ type, name: 'C' });
      const d = await owner.tags.create({ type, name: 'D' });
      const add = (tagId: string) => api.changeTags({ ids, action: 'add', tagId });
      await add(c.id);
      await add(c.id);

      for (const { id, initial } of rows)
        expect((await api.get({ id })).tagIds.toSorted()).toEqual([initial, c.id].toSorted());
      await Promise.all([api.changeTags({ ids, action: 'remove', tagId: c.id }), add(d.id)]);
      await api.changeTags({ ids, action: 'remove', tagId: c.id });

      for (const { id, initial } of rows)
        expect((await api.get({ id })).tagIds.toSorted()).toEqual([initial, d.id].toSorted());
    },
  );
  it('lists one type by name, refuses a repeated name and stays in its organisation', async () => {
    const owner = clientAs('org-tg-a');

    await owner.tags.create({ type: 'ticket', name: 'Urgent', colorCode: '#EF4444' });
    await owner.tags.create({ type: 'ticket', name: 'billing' });
    await owner.tags.create({ type: 'conversation', name: 'Urgent' });

    await expect(owner.tags.create({ type: 'ticket', name: 'URGENT' })).rejects.toMatchObject({
      code: 'TAG_NAME_TAKEN',
    });

    const { data: listed } = await owner.tags.list({ type: 'ticket' });

    expect(listed.map((tag) => tag.name)).toEqual(['billing', 'Urgent']);
    expect(listed[1]).not.toHaveProperty('orgId');
    await expect(owner.tags.list({ type: 'ticket', search: 'bil' })).resolves.toMatchObject({
      data: [{ name: 'billing' }],
    });
    await expect(clientAs('org-tg-b').tags.list({ type: 'ticket' })).resolves.toEqual({ data: [] });

    const { data: every } = await owner.tags.list({});

    expect(every.map((tag) => [tag.name, tag.type])).toEqual([
      ['billing', 'ticket'],
      ['Urgent', 'conversation'],
      ['Urgent', 'ticket'],
    ]);
  });

  it('lets members read tags and only settings managers change them', async () => {
    const owner = clientAs('org-tg-c');
    const agent = clientAs('org-tg-c', [PERMISSIONS.channelView], 'agent');

    const tag = await owner.tags.create({
      type: 'ticket',
      name: 'VIP',
      groupName: 'Priority',
      description: 'Same day reply',
    });

    await owner.tags.create({ type: 'ticket', name: 'Invoice', groupName: 'Billing' });

    for (const search of ['priority', 'day reply'])
      await expect(agent.tags.list({ search })).resolves.toMatchObject({
        data: [{ id: tag.id, groupName: 'Priority', description: 'Same day reply' }],
      });
    await expect(
      agent.tags.list({
        filter: JSON.stringify({
          match: 'all',
          rules: [{ path: 'subject.groupName', op: 'eq', value: 'Priority' }],
        }),
      }),
    ).resolves.toMatchObject({ data: [{ id: tag.id }] });
    await expect(agent.tags.get({ id: tag.id })).resolves.toMatchObject({ name: 'VIP' });
    await expect(agent.tags.update({ id: tag.id, name: 'Gold' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(owner.tags.update({ id: tag.id, name: 'Gold' })).resolves.toMatchObject({
      name: 'Gold',
    });
  });
});

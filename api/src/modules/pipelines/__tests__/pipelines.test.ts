import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { withOrg } from '#/db/client.ts';
import { clientAs } from '#/test/member.ts';

// Core checks a new ticket's fields.
vi.mock('#/core.ts', async (importOriginal) =>
  (await import('#/test/coreUnits.ts')).unitsStandIn(await importOriginal()),
);

describe('pipelines', () => {
  it('creates a pipeline with a status per stage, edits it, moves it and deletes it', async () => {
    const owner = clientAs('org-pl-a');
    const support = await owner.channels.create({ name: 'Support' });
    const billing = await owner.channels.create({ name: 'Billing' });

    const pipeline = await owner.pipelines.create({ channelId: support.id, name: 'Complaints' });

    expect(pipeline).toMatchObject({
      channelId: support.id,
      description: null,
      numberSize: null,
      slaPolicy: null,
      createdBy: 'user-org-pl-a',
      canManage: true,
    });
    expect(pipeline).not.toHaveProperty('orgId');

    const statuses = await owner.pipelines.statuses.list({ pipelineId: pipeline.id });

    expect(statuses.map((status) => [status.type, status.name])).toEqual([
      [1, 'New'],
      [2, 'Open'],
      [3, 'In progress'],
      [4, 'Resolved'],
      [5, 'Closed'],
      [6, 'Cancelled'],
    ]);

    await expect(
      owner.pipelines.update({
        id: pipeline.id,
        description: '  ',
        numberConfig: 'C{year}-',
        numberSize: 4,
        nameConfig: '{customer.firstName}',
      }),
    ).resolves.toMatchObject({ description: null, numberConfig: 'C{year}-', numberSize: 4 });
    await expect(owner.pipelines.update({ id: pipeline.id, numberSize: 9 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    // A pipeline takes its tickets to the channel it moves to, and goes with that channel.
    const ticket = await owner.tickets.create({ pipelineId: pipeline.id, name: 'Moves' });

    await expect(
      owner.pipelines.update({ id: pipeline.id, channelId: billing.id }),
    ).resolves.toMatchObject({ channelId: billing.id, numberConfig: 'C{year}-' });
    await expect(owner.pipelines.list({ channelId: support.id })).resolves.toMatchObject({
      pipelines: [],
      totalCount: 0,
    });
    await expect(owner.tickets.get({ id: ticket.id })).resolves.toMatchObject({
      channelId: billing.id,
    });

    await owner.channels.remove({ ids: [billing.id] });

    for (const gone of [
      () => owner.pipelines.get({ id: pipeline.id }),
      () => owner.tickets.get({ id: ticket.id }),
      () => owner.pipelines.statuses.update({ id: statuses[0]?.id ?? '', name: 'Gone' }),
    ])
      await expect(gone()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('keeps one SLA rule per priority and drops rules without a clock', async () => {
    const owner = clientAs('org-pl-b');
    const channel = await owner.channels.create({ name: 'Support' });
    const pipeline = await owner.pipelines.create({ channelId: channel.id, name: 'Main' });

    await expect(
      owner.pipelines.update({
        id: pipeline.id,
        slaPolicy: {
          enabled: true,
          warnBeforeMinutes: 30,
          rules: [
            { priority: 4, firstResponseMinutes: 60, resolutionMinutes: 480 },
            { priority: 1 },
          ],
        },
      }),
    ).resolves.toMatchObject({
      slaPolicy: {
        enabled: true,
        warnBeforeMinutes: 30,
        rules: [{ priority: 4, firstResponseMinutes: 60, resolutionMinutes: 480 }],
      },
    });

    await expect(
      owner.pipelines.update({
        id: pipeline.id,
        slaPolicy: {
          enabled: true,
          rules: [
            { priority: 2, resolutionMinutes: 60 },
            { priority: 2, resolutionMinutes: 90 },
          ],
        },
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('pages a channel newest first and counts every pipeline', async () => {
    const owner = clientAs('org-pl-c');
    const channel = await owner.channels.create({ name: 'Sales' });

    for (const name of ['First', 'Second', 'Third'])
      await owner.pipelines.create({ channelId: channel.id, name });

    const first = await owner.pipelines.list({ channelId: channel.id, limit: 2 });

    expect(first.totalCount).toBe(3);
    expect(first.pipelines.map((pipeline) => pipeline.name)).toEqual(['Third', 'Second']);

    const rest = await owner.pipelines.list({
      channelId: channel.id,
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });

    expect(rest.pipelines.map((pipeline) => pipeline.name)).toEqual(['First']);
    expect(rest.nextCursor).toBeNull();
    // Only the first page counts.
    expect(rest.totalCount).toBeUndefined();
  });

  it('narrows the list by search and the filter bar, counting only what matches', async () => {
    const owner = clientAs('org-pl-h');
    const channel = await owner.channels.create({ name: 'Support' });

    await owner.pipelines.create({ channelId: channel.id, name: 'Refunds', description: 'Money' });
    await owner.pipelines.create({ channelId: channel.id, name: 'Bugs' });

    const names = async (input: { search?: string; filter?: string }) => {
      const page = await owner.pipelines.list({ channelId: channel.id, ...input });

      return { names: page.pipelines.map((pipeline) => pipeline.name), total: page.totalCount };
    };

    await expect(names({ search: 'money' })).resolves.toEqual({ names: ['Refunds'], total: 1 });
    await expect(
      names({
        filter: JSON.stringify({
          match: 'all',
          rules: [{ path: 'subject.name', op: 'starts_with', value: 'bu' }],
        }),
      }),
    ).resolves.toEqual({ names: ['Bugs'], total: 1 });
    await expect(
      names({
        filter: JSON.stringify({
          match: 'all',
          rules: [{ path: 'subject.createdBy', op: 'eq', value: 'me' }],
        }),
      }),
    ).resolves.toEqual({ names: ['Bugs', 'Refunds'], total: 2 });
    await expect(
      names({
        filter: JSON.stringify({
          match: 'all',
          rules: [{ path: 'subject.numberSize', op: 'eq', value: 4 }],
        }),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
  });

  it('adds statuses last in their stage, even at once, and reorders a stage in one call', async () => {
    const owner = clientAs('org-pl-d');
    const channel = await owner.channels.create({ name: 'Support' });
    const pipeline = await owner.pipelines.create({ channelId: channel.id, name: 'Main' });
    const pipelineId = pipeline.id;

    const added = await Promise.all(
      ['Waiting', 'Escalated', 'On hold'].map((name) =>
        owner.pipelines.statuses.create({ pipelineId, type: 3, name, color: '#123abc' }),
      ),
    );

    expect(added.map((status) => status.order).toSorted((a, b) => a - b)).toEqual([1, 2, 3]);

    const stage = async () =>
      (await owner.pipelines.statuses.list({ pipelineId }))
        .filter((status) => status.type === 3)
        .map((status) => status.id);

    const ids = (await stage()).toReversed();

    expect(ids).toHaveLength(4);
    await expect(
      owner.pipelines.statuses.reorder({ pipelineId, type: 3, ids }),
    ).resolves.toMatchObject(ids.map((id, order) => ({ id, order })));
    await expect(stage()).resolves.toEqual(ids);

    // A stale list leaves a status out: the stage keeps its order.
    await expect(
      owner.pipelines.statuses.reorder({ pipelineId, type: 3, ids: ids.slice(1) }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const [first] = added;

    await expect(
      owner.pipelines.statuses.update({ id: first?.id ?? '', name: 'Paused', description: '' }),
    ).resolves.toMatchObject({ name: 'Paused', description: null, color: '#123abc' });

    const gone = added.slice(0, 2).map((status) => status.id);
    const { ids: removed } = await owner.pipelines.statuses.remove({ ids: gone });

    expect(removed.toSorted()).toEqual(gone.toSorted());
    await expect(stage()).resolves.toHaveLength(2);
  });

  it('lets channel members read pipelines and only admins change them', async () => {
    const owner = clientAs('org-pl-e');
    const joined = await owner.channels.create({ name: 'Joined' });
    const other = await owner.channels.create({ name: 'Other' });
    const pipeline = await owner.pipelines.create({ channelId: joined.id, name: 'Main' });
    const hidden = await owner.pipelines.create({ channelId: other.id, name: 'Secret' });
    const agent = clientAs('org-pl-e', [PERMISSIONS.channelView], 'agent-pl-e');

    await owner.channels.addMembers({ id: joined.id, userIds: ['agent-pl-e'] });

    await expect(agent.pipelines.list({ channelId: joined.id })).resolves.toMatchObject({
      pipelines: [{ id: pipeline.id, canManage: false }],
    });
    await expect(agent.pipelines.statuses.list({ pipelineId: pipeline.id })).resolves.toHaveLength(
      6,
    );
    await expect(agent.pipelines.get({ id: hidden.id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      agent.pipelines.update({ id: pipeline.id, name: 'Changed' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      agent.pipelines.create({ channelId: joined.id, name: 'Mine' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      agent.pipelines.statuses.create({ pipelineId: pipeline.id, type: 1, name: 'Mine' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // One pipeline the caller may not delete keeps them all.
    await owner.channels.addMembers({ id: other.id, userIds: ['agent-pl-e'] });
    await owner.channels.setRole({ id: other.id, userId: 'agent-pl-e', role: 'admin' });
    await expect(agent.pipelines.remove({ ids: [hidden.id, pipeline.id] })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(agent.pipelines.get({ id: hidden.id })).resolves.toMatchObject({
      canManage: true,
    });
  });

  it('shows members only tickets created today where the pipeline checks the date', async () => {
    const owner = clientAs('org-pl-i');
    const agent = clientAs('org-pl-i', [PERMISSIONS.channelView], 'agent-pl-i');
    const channel = await owner.channels.create({ name: 'Support', memberIds: ['agent-pl-i'] });
    const pipeline = await owner.pipelines.create({ channelId: channel.id, name: 'Main' });
    const today = await owner.tickets.create({ pipelineId: pipeline.id, name: 'Today' });
    const old = await owner.tickets.create({ pipelineId: pipeline.id, name: 'Yesterday' });

    const names = async (client: typeof owner) =>
      (await client.tickets.list({})).tickets.map((ticket) => ticket.name).toSorted();

    await withOrg('org-pl-i', (tx) =>
      tx.execute(sql`update frontline_tickets set created_at = now() - interval '1 day'
        where id = ${old.id}`),
    );
    await owner.pipelines.update({ id: pipeline.id, isCheckDate: true });

    await expect(names(agent)).resolves.toEqual([today.name]);
    // The channel's admins and the listed members see every ticket.
    await expect(names(owner)).resolves.toEqual(['Today', 'Yesterday']);
    await owner.pipelines.update({ id: pipeline.id, excludeCheckUserIds: ['agent-pl-i'] });
    await expect(names(agent)).resolves.toEqual(['Today', 'Yesterday']);
  });

  it('keeps a private pipeline, its statuses and tickets to the members it lists', async () => {
    const owner = clientAs('org-pl-j');
    const listed = clientAs('org-pl-j', [PERMISSIONS.channelView], 'listed-pl-j');
    const other = clientAs('org-pl-j', [PERMISSIONS.channelView], 'other-pl-j');

    const channel = await owner.channels.create({
      name: 'Support',
      memberIds: ['listed-pl-j', 'other-pl-j'],
    });

    const open = await owner.pipelines.create({ channelId: channel.id, name: 'Open' });
    const secret = await owner.pipelines.create({ channelId: channel.id, name: 'Secret' });
    await owner.tickets.create({ pipelineId: open.id, name: 'Everyone' });
    const kept = await owner.tickets.create({ pipelineId: secret.id, name: 'Kept' });

    await expect(
      owner.pipelines.update({ id: secret.id, visibility: 'private', memberIds: ['listed-pl-j'] }),
    ).resolves.toMatchObject({ visibility: 'private', memberIds: ['listed-pl-j'] });

    const sees = async (client: typeof owner) => ({
      pipelines: (await client.pipelines.list({ channelId: channel.id })).pipelines
        .map((row) => row.name)
        .toSorted(),
      choices: (await client.pipelines.choices()).pipelines.map((row) => row.name),
      statuses: new Set((await client.pipelines.choices()).statuses.map((row) => row.pipelineId)),
      tickets: (await client.tickets.list({})).tickets.map((row) => row.name).toSorted(),
      count: (await client.channels.list({})).channels[0]?.pipelineCount,
    });

    // The choices lead with the pipeline whose tickets changed last: Secret's ticket came second.
    await expect(sees(listed)).resolves.toEqual({
      pipelines: ['Open', 'Secret'],
      choices: ['Secret', 'Open'],
      statuses: new Set([open.id, secret.id]),
      tickets: ['Everyone', 'Kept'],
      count: 2,
    });
    // Its channel's admins see it too.
    await expect(sees(owner)).resolves.toMatchObject({ pipelines: ['Open', 'Secret'] });

    // Anyone else in the channel neither sees it nor files, reads or moves a ticket into it.
    await expect(sees(other)).resolves.toEqual({
      pipelines: ['Open'],
      choices: ['Open'],
      statuses: new Set([open.id]),
      tickets: ['Everyone'],
      count: 1,
    });

    for (const call of [
      () => other.pipelines.get({ id: secret.id }),
      () => other.tickets.get({ id: kept.id }),
      () => other.tickets.properties.values({ id: kept.id }),
      () => other.tickets.update({ id: kept.id, name: 'Renamed' }),
      () => other.tickets.bulkUpdate({ ids: [kept.id], pipelineId: open.id }),
      () => other.tickets.create({ pipelineId: secret.id, name: 'Sneak' }),
    ])
      await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it("doesn't show another organisation's pipelines", async () => {
    const owner = clientAs('org-pl-f');
    const channel = await owner.channels.create({ name: 'Support' });
    const pipeline = await owner.pipelines.create({ channelId: channel.id, name: 'Main' });

    await expect(clientAs('org-pl-g').pipelines.get({ id: pipeline.id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      clientAs('org-pl-g').pipelines.statuses.list({ pipelineId: pipeline.id }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

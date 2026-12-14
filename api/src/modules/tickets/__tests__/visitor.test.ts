import { sql } from 'drizzle-orm';
import { withOrg } from '#/db/client.ts';
import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { serve } from '#/test/http.ts';
import { coreTicketFields } from '#/test/coreUnits.ts';
import { clientAs } from '#/test/member.ts';
import { asked } from '../../integrations/__tests__/standIns.ts';
import { runJob } from '../../integrations/__tests__/fakes.ts';
import { tokenOf } from '../../messenger/session.ts';
import { subscribe } from '../../messenger/stream.ts';

// Core checks a new ticket's fields.
vi.mock('#/core.ts', async (importOriginal) =>
  (await import('#/test/coreUnits.ts')).unitsStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('#/modules/integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

const messenger = serve('/api/public/messenger');

it('checks the default and explicit destinations before filing or moving a member ticket', async () => {
  const orgId = 'org-destination';
  const owner = clientAs(orgId);
  const channel = await owner.channels.create({ name: 'Support', memberIds: ['ann'] });
  const ann = clientAs(orgId, [PERMISSIONS.channelView], 'ann');

  const { id: pipelineId } = await owner.pipelines.create({
    channelId: channel.id,
    name: 'Support',
  });

  const [first, second] = await owner.pipelines.statuses.list({ pipelineId });
  const id = first?.id ?? '';
  const data = { pipelineId, name: 'Restricted' };

  const ticket = await owner.tickets.create({
    ...data,
    statusId: second?.id,
    subscribedUserIds: ['ann'],
  });

  await owner.pipelines.statuses.update({ id, canMoveMemberIds: ['bob'] });
  await expect(ann.tickets.create(data)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(ann.tickets.update({ id: ticket.id, statusId: id })).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  await owner.pipelines.statuses.update({ id, canMoveMemberIds: [], visibilityType: 'private' });
  await expect(ann.tickets.create({ ...data, statusId: id })).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  expect((await owner.tickets.list({ pipelineId })).totalCount).toBe(1);
  await owner.tickets.update({ id: ticket.id, statusId: id });
  await expect(ann.tickets.get({ id: ticket.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });

  const events = await withOrg(orgId, (tx) =>
    tx.execute(sql`select type,notify from core_events where entity_id=${ticket.id} order by seq`),
  );

  expect(events.rows).toEqual([
    { type: 'frontline.ticket.created', notify: null },
    { type: 'frontline.ticket.moved', notify: null },
  ]);
});

it('keeps one warning and breach per clock across retries, cancellation and transfer', async () => {
  const orgId = 'org-clock';
  const owner = clientAs(orgId);
  const channel = await owner.channels.create({ name: 'Care' });
  const pipeline = await owner.pipelines.create({ channelId: channel.id, name: 'Returns' });
  const other = await owner.pipelines.create({ channelId: channel.id, name: 'Service' });

  const policy = {
    enabled: true,
    warnBeforeMinutes: 1,
    rules: [{ priority: 0 as const, firstResponseMinutes: 3, resolutionMinutes: 7 }],
  };

  await owner.pipelines.update({ id: pipeline.id, slaPolicy: policy });
  await owner.pipelines.update({ id: other.id, slaPolicy: policy });
  const statuses = await owner.pipelines.statuses.list({ pipelineId: pipeline.id });
  const stage = (type: number) => statuses.find((row) => row.type === type)?.id ?? '';
  const ticket = await owner.tickets.create({ pipelineId: pipeline.id, name: 'Lost parcel' });
  const { id } = ticket;
  const job = { orgId, name: 'tickets.sla', payload: { ticketId: id } };
  const runAt = new Date(ticket.createdAt.getTime() + 120000);
  expect(asked.jobs).toContainEqual(expect.objectContaining({ ...job, runAt }));
  await withOrg(orgId, (tx) =>
    tx.execute(
      sql`update frontline_tickets set first_response_due_at=now()+interval '30 seconds', resolution_due_at=now() where id=${id}`,
    ),
  );
  await Promise.all([runJob(job), runJob(job)]);
  const warned = await owner.tickets.get({ id });
  expect(warned.firstResponseWarnedAt).toBeInstanceOf(Date);
  expect(warned.resolutionWarnedAt).toBeNull();
  const rules = [{ priority: 0 as const, firstResponseMinutes: 5, resolutionMinutes: 7 }];
  await owner.pipelines.update({ id: pipeline.id, slaPolicy: { ...policy, rules } });
  expect((await owner.tickets.get({ id })).firstResponseWarnedAt).toBeNull();
  await withOrg(orgId, (tx) =>
    tx.execute(
      sql`update frontline_tickets set first_response_due_at=now(), sla_started_at=null where id=${id}`,
    ),
  );
  await runJob(job);

  const events = await withOrg(orgId, (tx) =>
    tx.execute(
      sql`select type from core_events where entity_id=${id} and type like '%.sla_%' order by seq`,
    ),
  );

  expect(events.rows).toEqual([
    { type: 'frontline.ticket.sla_warning' },
    { type: 'frontline.ticket.sla_breached' },
    { type: 'frontline.ticket.sla_breached' },
  ]);
  const changed = await owner.tickets.update({ id, priority: 1 });
  expect(changed.resolutionBreachedAt).toBeInstanceOf(Date);
  expect(changed.firstResponseSla).toBe('overdue');
  const cancelled = await owner.tickets.update({ id, statusId: stage(6) });
  expect(cancelled).toMatchObject({
    resolutionSla: 'cancelled',
    firstRespondedAt: null,
    resolutionBreachedAt: changed.resolutionBreachedAt,
  });
  const reopened = await owner.tickets.update({ id, statusId: stage(1), priority: 0 });
  expect(reopened).toMatchObject({
    firstResponseSla: 'due',
    resolutionSla: 'due',
    resolutionBreachedAt: null,
  });
  const answered = await owner.tickets.update({ id, statusId: stage(2) });
  expect(answered.firstResponseSla).toBe('met');
  const [moved] = await owner.tickets.bulkUpdate({ ids: [id], pipelineId: other.id });
  expect(moved?.firstRespondedAt).toBeNull();
  expect(moved?.resolutionDueAt?.getTime()).toBe(Number(moved?.slaStartedAt) + 420000);
  await owner.pipelines.update({ id: other.id, slaPolicy: { ...policy, enabled: false } });
  await expect(owner.tickets.get({ id })).resolves.toMatchObject({
    resolutionSla: null,
    firstResponseSla: null,
  });

  const draft = { pipelineId: pipeline.id, name: 'Archive before deadline' };
  const another = await owner.tickets.create({ ...draft, statusId: stage(3) });
  expect(another.firstResponseSla).toBe('met');
  const archived = await owner.tickets.update({ id: another.id, state: 'archived' });
  expect(archived.resolutionSla).toBe('archived');
  await withOrg(orgId, (tx) =>
    tx.execute(sql`update frontline_tickets set resolution_due_at=now() where id=${another.id}`),
  );
  const sweep = { ...job, payload: {} };
  await runJob(sweep);
  expect((await owner.tickets.get({ id: another.id })).resolutionBreachedAt).toBeNull();
  await owner.tickets.update({ id: another.id, state: 'active', statusId: stage(6) });
  await runJob(sweep);
  expect((await owner.tickets.get({ id: another.id })).resolutionBreachedAt).toBeNull();
});

describe("a messenger visitor's tickets", () => {
  it('lets a messenger visitor file tickets in the pipelines it offers and follow only theirs', async () => {
    const owner = clientAs('org-tk-visitor');
    const channel = await owner.channels.create({ name: 'Support' });
    const pipeline = await owner.pipelines.create({ channelId: channel.id, name: 'Main' });
    const statuses = await owner.pipelines.statuses.list({ pipelineId: pipeline.id });
    const elsewhere = await owner.channels.create({ name: 'Sales' });
    const foreign = await owner.pipelines.create({ channelId: elsewhere.id, name: 'Leads' });
    const tag = await owner.tags.create({ type: 'ticket', name: 'Shipping' });

    const integration = await owner.integrations.create({
      channelId: channel.id,
      kind: 'messenger',
      name: 'Website',
      config: { ticketPipelineIds: [pipeline.id, foreign.id] },
    });

    const visitor = { orgId: 'org-tk-visitor', integrationId: integration.id, verified: false };
    const ann = await tokenOf({ ...visitor, customerId: 'customer-ann', identified: true });
    const anonymous = await tokenOf({ ...visitor, customerId: 'customer-bob', identified: false });
    const file = { pipelineId: pipeline.id, name: 'Broken zip', tagIds: [tag.id] };

    // Only the pipeline of the messenger's own channel is offered.
    expect((await messenger.get('/tickets/forms', ann)).body).toMatchObject({
      pipelines: [{ id: pipeline.id, name: 'Main' }],
      tags: [{ id: tag.id, name: 'Shipping', colorCode: null }],
    });
    expect((await messenger.post('/tickets', file, anonymous)).status).toBe(403);
    expect(
      (await messenger.post('/tickets', { ...file, pipelineId: foreign.id }, ann)).status,
    ).toBe(400);

    // A field required on the new ticket form binds a member's ticket, not the visitor's.
    coreTicketFields.required = ['size'];

    await expect(owner.tickets.create({ pipelineId: pipeline.id, name: 'Late' })).rejects.toThrow(
      'Size is required',
    );

    const filed = await messenger.post('/tickets', file, ann);

    coreTicketFields.required = [];

    expect(filed).toMatchObject({ status: 201, body: { name: 'Broken zip', status: 'New' } });
    expect(await owner.tickets.list({})).toMatchObject({
      tickets: [{ customerId: 'customer-ann', createdBy: null, tagIds: [tag.id] }],
    });
    expect((await messenger.get('/tickets', ann)).body).toEqual([
      expect.objectContaining({ name: 'Broken zip', pipeline: 'Main' }),
    ]);
    expect((await messenger.get('/tickets', anonymous)).body).toEqual([]);

    // The team moving Ann's ticket on to Bob tells both their messengers' streams, so it leaves
    // her ticket tab and joins his.
    const heard: string[] = [];
    const id = (await owner.tickets.list({})).tickets[0]?.id ?? '';
    const resolved = statuses.find((status) => status.type === 4)?.id ?? '';

    const listen = (who: string) =>
      subscribe('org-tk-visitor', `customer-${who}`, (n) => heard.push(`${who} ${n.event}`));

    const stops = [await listen('ann'), await listen('bob')];

    await owner.tickets.update({ id, statusId: resolved, customerId: 'customer-bob' });
    await vi.waitFor(() => expect(heard.toSorted()).toEqual(['ann ticket', 'bob ticket']));

    for (const stop of stops) stop();
  });

  it("shows the visitor the comments the ticket's members write to them, and takes back one", async () => {
    const orgId = 'org-tk-comments';
    const owner = clientAs(orgId);
    const channel = await owner.channels.create({ name: 'Support', memberIds: ['teammate'] });
    const pipeline = await owner.pipelines.create({ channelId: channel.id, name: 'Main' });
    const teammate = clientAs(orgId, [PERMISSIONS.channelView], 'teammate');
    const outsider = clientAs(orgId, [PERMISSIONS.channelView], 'outsider');

    const integration = await owner.integrations.create({
      channelId: channel.id,
      kind: 'messenger',
      name: 'Website',
      config: { ticketPipelineIds: [pipeline.id] },
    });

    const ann = await tokenOf({
      orgId,
      integrationId: integration.id,
      verified: false,
      customerId: 'customer-ann',
      identified: true,
    });

    const filed = await messenger.post('/tickets', { pipelineId: pipeline.id, name: 'Zip' }, ann);
    const ticketId = (await owner.tickets.list({})).tickets[0]?.id ?? '';

    expect(filed.body).toMatchObject({ comments: [] });

    const heard: string[] = [];
    const stop = await subscribe(orgId, 'customer-ann', (n) => heard.push(n.event));
    const comment = await teammate.tickets.addComment({ ticketId, body: 'Sent a new one today.' });

    await vi.waitFor(() => expect(heard).toEqual(['ticket']));
    stop();

    expect((await messenger.get('/tickets', ann)).body).toMatchObject([
      { comments: [{ id: comment.id, body: 'Sent a new one today.' }] },
    ]);
    await expect(owner.tickets.comments({ ticketId })).resolves.toMatchObject([
      { body: 'Sent a new one today.', createdBy: 'teammate', canRemove: false },
    ]);

    // Only the channel's members write on its tickets, and only the author takes one back.
    await expect(outsider.tickets.addComment({ ticketId, body: 'Hi' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(owner.tickets.removeComment({ id: comment.id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(clientAs('org-tk-other').tickets.comments({ ticketId })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    await teammate.tickets.removeComment({ id: comment.id });

    expect((await messenger.get('/tickets', ann)).body).toEqual([
      expect.objectContaining({ comments: [] }),
    ]);
  });
  it('remembers the conversation a member made a ticket from, one they see', async () => {
    const orgId = 'org-tk-source';
    const owner = clientAs(orgId);
    const channel = await owner.channels.create({ name: 'Support', memberIds: ['clerk'] });
    const pipeline = await owner.pipelines.create({ channelId: channel.id, name: 'Main' });
    const sales = await owner.channels.create({ name: 'Sales', memberIds: ['teammate'] });
    const leads = await owner.pipelines.create({ channelId: sales.id, name: 'Leads' });

    const teammate = clientAs(
      orgId,
      [PERMISSIONS.channelView, PERMISSIONS.inboxView, PERMISSIONS.inboxAll],
      'teammate',
    );

    // In the conversation's channel, but without the inbox.
    const clerk = clientAs(orgId, [PERMISSIONS.channelView], 'clerk');

    const integration = await owner.integrations.create({
      channelId: channel.id,
      kind: 'messenger',
      name: 'Website',
      config: {},
    });

    const ann = await tokenOf({
      orgId,
      integrationId: integration.id,
      verified: false,
      customerId: 'customer-ann',
      identified: true,
    });

    const { conversationId } = z
      .object({ conversationId: z.string() })
      .parse((await messenger.post('/messages', { content: 'My zip is broken' }, ann)).body);

    const ticket = await owner.tickets.create({
      pipelineId: pipeline.id,
      name: 'Broken zip',
      customerId: 'customer-ann',
      conversationId,
    });

    expect(ticket).toMatchObject({ conversationId, customerId: 'customer-ann' });
    await owner.tickets.create({ pipelineId: pipeline.id, name: 'Other' });

    const filter = JSON.stringify({
      match: 'all',
      rules: [{ path: 'subject.conversationId', op: 'eq', value: conversationId }],
    });

    await expect(owner.tickets.list({ filter })).resolves.toMatchObject({
      tickets: [{ id: ticket.id, conversationId }],
      totalCount: 1,
    });
    // A member outside the conversation's channel can't name it.
    await expect(
      teammate.tickets.create({ pipelineId: leads.id, name: 'Zip', conversationId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      clerk.tickets.create({ pipelineId: pipeline.id, name: 'Zip', conversationId }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

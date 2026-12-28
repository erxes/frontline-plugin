import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { agents } from '#/db/agents.ts';
import { withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { tickets } from '#/db/tickets.ts';
import { only } from '#/test/filter.ts';
import { clientAs } from '#/test/member.ts';

// Core checks a new ticket's fields.
vi.mock('#/core.ts', async (importOriginal) =>
  (await import('#/test/coreUnits.ts')).unitsStandIn(await importOriginal()),
);

/** 1 to 3 March 2026 in Ulaanbaatar. */
const PERIOD = {
  from: new Date('2026-03-01T00:00:00+08:00'),
  to: new Date('2026-03-04T00:00:00+08:00'),
  timeZone: 'Asia/Ulaanbaatar',
};

const IN_PERIOD = new Date('2026-03-02T02:00:00Z');

describe('a report card’s filter', () => {
  it('narrows a report as it narrows the list of the same records', async () => {
    const orgId = 'org-rf-conversations';
    const owner = clientAs(orgId);
    const channel = await owner.channels.create({ name: 'Support' });

    const messenger = await owner.integrations.create({
      channelId: channel.id,
      kind: 'messenger',
      name: 'Website',
      config: {},
    });

    await withOrg(orgId, (tx) =>
      tx.insert(conversations).values(
        ['teammate', null, null].map((assigneeId) => ({
          orgId,
          channelId: channel.id,
          integrationId: messenger.id,
          customerId: 'customer-1',
          assigneeId,
          createdAt: IN_PERIOD,
        })),
      ),
    );

    const theirs = only('subject.assigneeId', 'teammate');

    await expect(owner.reports.conversations(PERIOD)).resolves.toMatchObject({ started: 3 });
    await expect(owner.reports.conversations({ ...PERIOD, filter: theirs })).resolves.toMatchObject(
      { started: 1, unresolved: 1 },
    );
    await expect(owner.conversations.list({ filter: theirs })).resolves.toMatchObject({
      totalCount: 1,
    });

    // The source is a field of the inbox's filter too.
    await expect(
      owner.reports.conversations({ ...PERIOD, filter: only('subject.kind', 'facebook') }),
    ).resolves.toMatchObject({ started: 0 });
  });

  it('refuses a rule on a field the list has no column for', async () => {
    const owner = clientAs('org-rf-unknown');

    await expect(
      owner.reports.calls({ ...PERIOD, filter: only('subject.nothing', 'x') }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('tickets by property', () => {
  it('counts the period’s tickets by a custom field’s values, each option of a multi-pick apart', async () => {
    const orgId = 'org-rf-properties';
    const owner = clientAs(orgId);
    const channel = await owner.channels.create({ name: 'Support' });
    const pipeline = await owner.pipelines.create({ channelId: channel.id, name: 'Main' });

    const values: (typeof tickets.$inferInsert)['propertiesData'][] = [
      { colour: 'red' },
      { colour: ['red', 'blue'] },
      { colour: '' },
      { size: 'large' },
      { colour: 'green' },
    ];

    for (const [index, propertiesData] of values.entries()) {
      const { id } = await owner.tickets.create({ pipelineId: pipeline.id, name: `T${index}` });

      // The last one came before the period.
      const createdAt = index === values.length - 1 ? new Date('2026-02-01T00:00:00Z') : IN_PERIOD;

      await withOrg(orgId, (tx) =>
        tx.update(tickets).set({ propertiesData, createdAt }).where(eq(tickets.id, id)),
      );
    }

    await expect(owner.reports.ticketProperties({ ...PERIOD, fieldId: 'colour' })).resolves.toEqual(
      [
        { value: 'red', count: 2 },
        { value: 'blue', count: 1 },
      ],
    );

    await expect(
      clientAs('org-rf-elsewhere').reports.ticketProperties({ ...PERIOD, fieldId: 'colour' }),
    ).resolves.toEqual([]);
  });

  it('narrows what each bot did in Facebook chats to the channels the member sees', async () => {
    const orgId = 'org-rf-bots';
    const owner = clientAs(orgId);
    const teammate = clientAs(orgId, [PERMISSIONS.inboxView], 'teammate');
    const support = await owner.channels.create({ name: 'Support', memberIds: ['teammate'] });
    const sales = await owner.channels.create({ name: 'Sales' });
    const before = new Date('2026-02-20T00:00:00Z');

    await withOrg(orgId, async (tx) => {
      await tx.insert(agents).values({
        id: 'agent-shop',
        orgId,
        name: 'Shop assistant',
        instructions: 'Be short.',
        createdBy: 'owner',
      });

      await tx.insert(integrations).values(
        [support.id, sales.id].map((channelId) => ({
          id: `page-${channelId}`,
          orgId,
          channelId,
          kind: 'facebook',
          name: 'Page',
          createdBy: 'owner',
        })),
      );

      const chat = (id: string, channelId: string, createdAt = IN_PERIOD, externalId = id) => ({
        id,
        orgId,
        channelId,
        externalId,
        integrationId: `page-${channelId}`,
        customerId: 'customer-1',
        createdAt,
      });

      await tx
        .insert(conversations)
        .values([
          chat('bots-new', support.id),
          chat('bots-second', support.id),
          chat('bots-note', support.id),
          chat('bots-old', support.id, before),
          chat('bots-comment', support.id, IN_PERIOD, 'comment:post-9:person-1'),
          chat('bots-sales', sales.id),
        ]);

      const by = (conversationId: string, agentId: string | null) => ({
        orgId,
        conversationId,
        providerData: agentId ? { agentId } : null,
        createdAt: IN_PERIOD,
      });

      await tx.insert(messages).values([
        by('bots-new', 'agent-shop'),
        by('bots-new', 'agent-shop'),
        by('bots-second', 'agent-shop'),
        by('bots-second', 'agent-gone'),
        by('bots-second', null),
        // An older conversation's answer is a message of the period, not a conversation of it.
        by('bots-old', 'agent-shop'),
        // The note an agent leaves the team is not an answer.
        { ...by('bots-note', null), internal: true },
        by('bots-comment', 'agent-shop'),
        by('bots-sales', 'agent-shop'),
      ]);
    });

    const theirs = {
      conversations: 3,
      botConversations: 2,
      bot: 6,
      bots: [
        { agentId: 'agent-shop', name: 'Shop assistant', conversations: 2, messages: 4 },
        { agentId: 'agent-gone', name: null, conversations: 1, messages: 1 },
        { agentId: null, name: null, conversations: 1, messages: 1 },
      ],
    };

    await expect(teammate.reports.meta(PERIOD)).resolves.toMatchObject(theirs);
    await expect(
      owner.reports.meta({ ...PERIOD, filter: only('subject.channelId', support.id) }),
    ).resolves.toMatchObject(theirs);
    await expect(owner.reports.meta(PERIOD)).resolves.toMatchObject({ bot: 7 });
    await expect(clientAs('org-rf-elsewhere').reports.meta(PERIOD)).resolves.toMatchObject({
      bots: [],
    });
  });
});

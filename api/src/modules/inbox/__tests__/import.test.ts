import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { pool, withOrg } from '#/db/client.ts';
import { manifest } from '#/manifest.ts';
import { clientAs } from '#/test/member.ts';
import { asked } from '../../integrations/__tests__/standIns.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

// Core's stand-in knows this customer.
const CUSTOMER = 'customer-88001122';

/** A past conversation from an old inbox: the customer asked, a member answered, then a note. */
const pastConversation = (channelId: string, id = 'old-conversation-1') => ({
  id,
  channelId,
  customerId: CUSTOMER,
  assigneeId: 'agent',
  status: 'resolved' as const,
  createdAt: '2025-03-01T09:00:00Z',
  resolvedAt: '2025-03-01T12:00:00Z',
  messages: [
    // Out of order, as an export may list them.
    {
      id: `${id}-reply`,
      from: 'team' as const,
      userId: 'agent',
      content: '',
      html: '<p>We have <strong>two</strong> rooms left</p>',
      createdAt: '2025-03-01T09:05:00Z',
    },
    {
      id: `${id}-ask`,
      from: 'customer' as const,
      content: 'Is a room free on Friday?',
      attachments: [{ url: 'https://old.example.mn/read-file?key=photo.jpg', name: 'photo.jpg' }],
      createdAt: '2025-03-01T09:00:00Z',
    },
    {
      id: `${id}-note`,
      from: 'team' as const,
      userId: 'agent',
      content: 'Booked by phone',
      internal: true,
      createdAt: '2025-03-01T09:30:00Z',
    },
  ],
});

/** What `run` returns, and the topics `core_live_signal()` sends on `core_live` for `orgId` meanwhile. */
const signalled = async <T>(orgId: string, run: () => Promise<T>) => {
  const topics: string[] = [];
  const listener = await pool.connect();

  listener.on('notification', ({ payload }) => {
    const signal = z.object({ o: z.string(), t: z.string() }).parse(JSON.parse(payload ?? '{}'));

    if (signal.o === orgId) topics.push(signal.t);
  });

  try {
    await listener.query('LISTEN core_live');
    const result = await run();

    await vi.waitFor(() => expect(topics.length).toBeGreaterThan(0));

    return { result, topics };
  } finally {
    await listener.query('UNLISTEN core_live');
    listener.removeAllListeners('notification');
    listener.release();
  }
};

const eventCount = async (orgId: string) => {
  const { rows } = await withOrg(orgId, (tx) =>
    tx.execute<{ count: string }>(sql`select count(*) from core_events where org_id = ${orgId}`),
  );

  return Number(rows[0]?.count);
};

describe('importing a conversation', () => {
  it('keeps its dates, status, assignee and who wrote each message, and sends nothing', async () => {
    const owner = clientAs('org-imp-past');
    const channel = await owner.channels.create({ name: 'Front desk', memberIds: ['agent'] });
    const events = await eventCount('org-imp-past');
    const jobs = asked.jobs.length;
    const notifications = asked.notifications.length;

    // Open inbox screens refresh, and that is all.
    const { result: imported, topics } = await signalled('org-imp-past', () =>
      owner.conversations.import(pastConversation(channel.id)),
    );

    expect(topics.toSorted()).toEqual(['conversation.old-conversation-1', 'conversations']);
    expect(imported).toMatchObject({ id: 'old-conversation-1', messageCount: 2, created: true });

    const conversation = await owner.conversations.get({ id: imported.id });

    expect(conversation).toMatchObject({
      channelId: channel.id,
      kind: 'imported',
      integrationName: 'Imported history',
      customerId: CUSTOMER,
      status: 'resolved',
      assigneeId: 'agent',
      operator: 'person',
      content: 'We have two rooms left',
      messageCount: 2,
      customerRespondedLast: false,
      participantIds: ['agent'],
      createdAt: new Date('2025-03-01T09:00:00Z'),
      lastMessageAt: new Date('2025-03-01T09:05:00Z'),
      firstRespondedAt: new Date('2025-03-01T09:05:00Z'),
      firstRespondedBy: 'agent',
      resolvedAt: new Date('2025-03-01T12:00:00Z'),
      waitingSince: null,
    });

    const { messages } = await owner.conversations.messages.list({ conversationId: imported.id });

    expect(
      messages
        .map(({ id, customerId, userId, internal, content, html, attachments, createdAt }) => ({
          id,
          customerId,
          userId,
          internal,
          content,
          html,
          attachments,
          createdAt,
        }))
        .toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    ).toEqual([
      {
        id: 'old-conversation-1-ask',
        customerId: CUSTOMER,
        userId: null,
        internal: false,
        content: 'Is a room free on Friday?',
        html: null,
        attachments: [{ url: 'https://old.example.mn/read-file?key=photo.jpg', name: 'photo.jpg' }],
        createdAt: new Date('2025-03-01T09:00:00Z'),
      },
      {
        id: 'old-conversation-1-reply',
        customerId: null,
        userId: 'agent',
        internal: false,
        content: 'We have two rooms left',
        html: '<p>We have <strong>two</strong> rooms left</p>',
        attachments: [],
        createdAt: new Date('2025-03-01T09:05:00Z'),
      },
      {
        id: 'old-conversation-1-note',
        customerId: null,
        userId: 'agent',
        internal: true,
        content: 'Booked by phone',
        html: null,
        attachments: [],
        createdAt: new Date('2025-03-01T09:30:00Z'),
      },
    ]);

    // No reply went out, and nothing was announced.
    expect(messages.find(({ id }) => id === 'old-conversation-1-reply')?.deliveryStatus).toBe(
      'sent',
    );
    expect(asked.jobs.length).toBe(jobs);
    expect(asked.notifications.length).toBe(notifications);
    expect(await eventCount('org-imp-past')).toBe(events);
  });

  it('returns the first copy when it is imported again', async () => {
    const owner = clientAs('org-imp-again');
    const channel = await owner.channels.create({ name: 'Front desk' });
    const first = await owner.conversations.import(pastConversation(channel.id, 'old-again'));

    const again = await owner.conversations.import({
      ...pastConversation(channel.id, 'old-again'),
      status: 'open',
    });

    expect(again).toEqual({ ...first, created: false });
    expect((await owner.conversations.get({ id: first.id })).status).toBe('resolved');
    expect(
      (await owner.conversations.messages.list({ conversationId: first.id })).messages,
    ).toHaveLength(3);
  });

  it("puts a channel's conversations in one Imported history integration that takes notes only", async () => {
    const owner = clientAs('org-imp-history');
    const channel = await owner.channels.create({ name: 'Front desk' });
    const first = await owner.conversations.import(pastConversation(channel.id, 'old-a'));
    const second = await owner.conversations.import(pastConversation(channel.id, 'old-b'));

    expect(second.integrationId).toBe(first.integrationId);
    expect(
      (await owner.integrations.list({ channelId: channel.id })).map(({ kind }) => kind),
    ).toEqual(['imported']);

    await expect(
      owner.conversations.messages.create({ conversationId: first.id, content: 'Hello again' }),
    ).rejects.toMatchObject({ message: 'This conversation takes internal notes only' });

    // No agent answers it, and no member makes a second one beside it.
    await expect(
      owner.integrations.setAgent({ id: first.integrationId, agentId: 'agent-1' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      owner.integrations.create({
        channelId: channel.id,
        kind: 'imported',
        name: 'Imported history',
        config: {},
      }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'Imported history comes in with conversations.import',
    });
  });

  it("goes in the channel's own integration when its account is connected", async () => {
    const owner = clientAs('org-imp-connected');
    const channel = await owner.channels.create({ name: 'Front desk' });
    const other = await owner.channels.create({ name: 'Sales' });

    const website = await owner.integrations.create({
      channelId: channel.id,
      kind: 'messenger',
      name: 'Website',
      config: {},
    });

    const imported = await owner.conversations.import({
      ...pastConversation(channel.id, 'old-website'),
      integrationId: website.id,
    });

    expect(imported.integrationId).toBe(website.id);
    expect((await owner.conversations.get({ id: imported.id })).kind).toBe('messenger');

    await expect(
      owner.conversations.import({
        ...pastConversation(other.id, 'old-elsewhere'),
        integrationId: website.id,
      }),
    ).rejects.toMatchObject({ message: 'That integration is in another channel' });
  });

  it('refuses a customer core does not know, and an id another conversation has', async () => {
    const owner = clientAs('org-imp-refused');
    const channel = await owner.channels.create({ name: 'Front desk' });

    await expect(
      owner.conversations.import({ ...pastConversation(channel.id), customerId: 'customer-gone' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Core has no such customer' });

    await owner.conversations.import(pastConversation(channel.id, 'old-x'));

    const clash = pastConversation(channel.id, 'old-y');

    await expect(
      owner.conversations.import({
        ...clash,
        messages: clash.messages.map((message) => ({
          ...message,
          id: `old-x${message.id.slice(5)}`,
        })),
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    await expect(owner.conversations.get({ id: 'old-y' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    // Ids are kept as they were, so another organisation can't import the same one.
    const elsewhere = clientAs('org-imp-elsewhere');
    const theirs = await elsewhere.channels.create({ name: 'Front desk' });

    await expect(
      elsewhere.conversations.import(pastConversation(theirs.id, 'old-x')),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('is for owners: every permission set together still lacks it', async () => {
    const granted = manifest.permissionSets.flatMap((set) => set.permissions);
    const admin = clientAs('org-imp-admin', granted);
    const channel = await clientAs('org-imp-admin').channels.create({ name: 'Front desk' });

    expect(granted.length).toBeGreaterThan(0);
    await expect(
      admin.conversations.import(pastConversation(channel.id, 'old-admin')),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'You need the frontline.conversation.import permission',
    });
  });
});

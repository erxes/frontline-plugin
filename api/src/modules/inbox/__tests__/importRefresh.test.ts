import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { withOrg } from '#/db/client.ts';
import { conversations, messages as messageRows } from '#/db/inbox.ts';
import { clientAs } from '#/test/member.ts';
import { pastConversation } from './pastConversation.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

describe('importing a conversation again with refresh', () => {
  it("writes its messages' text and files again with refresh, keeping all else", async () => {
    const owner = clientAs('org-imp-refresh');
    const channel = await owner.channels.create({ name: 'Front desk' });
    const past = pastConversation(channel.id, 'old-fix');
    const first = await owner.conversations.import(past);

    await owner.conversations.messages.create({
      conversationId: first.id,
      content: 'Called back',
      internal: true,
    });

    const photo = { url: '/core/v1/files/file-1/download', name: 'photo.jpg', type: 'image/jpeg' };

    const fixed = {
      ...past,
      status: 'open' as const,
      refresh: true,
      messages: past.messages.map((message) =>
        message.id === 'old-fix-ask'
          ? { ...message, content: 'Is a room free on Saturday?', attachments: [photo] }
          : message.id === 'old-fix-reply'
            ? { ...message, html: '<p>One room left</p>' }
            : message,
      ),
    };

    const again = await owner.conversations.import(fixed);

    expect(again).toMatchObject({ id: first.id, created: false, refreshed: 3 });

    const conversation = await owner.conversations.get({ id: first.id });
    const { messages } = await owner.conversations.messages.list({ conversationId: first.id });
    const byId = new Map(messages.map((message) => [message.id, message]));

    expect(conversation.status).toBe('resolved');
    expect(byId.get('old-fix-ask')).toMatchObject({
      content: 'Is a room free on Saturday?',
      attachments: [photo],
    });
    expect(byId.get('old-fix-reply')).toMatchObject({
      content: 'One room left',
      html: '<p>One room left</p>',
    });
    expect(messages.map((message) => message.content)).toContain('Called back');
    expect(messages).toHaveLength(4);
  });

  it('leaves a message a member edited since as it is', async () => {
    const owner = clientAs('org-imp-edited');
    const agent = clientAs('org-imp-edited', undefined, 'agent');
    const channel = await owner.channels.create({ name: 'Front desk', memberIds: ['agent'] });
    const past = pastConversation(channel.id, 'old-edit');

    await owner.conversations.import(past);
    await agent.conversations.messages.update({
      id: 'old-edit-reply',
      content: 'Two rooms, sorry',
    });

    const again = await owner.conversations.import({
      ...past,
      refresh: true,
      messages: past.messages.map((message) =>
        message.id === 'old-edit-reply' ? { ...message, html: '<p>Old text</p>' } : message,
      ),
    });

    expect(again.refreshed).toBe(2);

    const { messages } = await owner.conversations.messages.list({ conversationId: 'old-edit' });

    expect(messages.find((message) => message.id === 'old-edit-reply')?.content).toBe(
      'Two rooms, sorry',
    );
  });
  it('refuses to refresh a conversation that is in another channel', async () => {
    const owner = clientAs('org-imp-elsewhere');
    const desk = await owner.channels.create({ name: 'Front desk' });
    const spa = await owner.channels.create({ name: 'Spa' });
    const past = pastConversation(desk.id, 'old-elsewhere');

    await owner.conversations.import(past);

    await expect(
      owner.conversations.import({ ...past, channelId: spa.id, refresh: true }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('keeps a message written here since, though its id is sent', async () => {
    const owner = clientAs('org-imp-native');
    const channel = await owner.channels.create({ name: 'Front desk' });
    const past = pastConversation(channel.id, 'old-native');

    await owner.conversations.import(past);

    const written = await owner.conversations.messages.create({
      conversationId: 'old-native',
      content: 'We kept a room for you',
      internal: true,
    });

    const again = await owner.conversations.import({
      ...past,
      refresh: true,
      messages: [
        ...past.messages,
        {
          id: written.id,
          from: 'team',
          html: '<p>Not this</p>',
          createdAt: '2024-05-01T09:10:00Z',
        },
      ],
    });

    expect(again.refreshed).toBe(3);

    const { messages } = await owner.conversations.messages.list({ conversationId: 'old-native' });

    expect(messages.find((message) => message.id === written.id)?.content).toBe(
      'We kept a room for you',
    );
  });

  it('adds the members a refreshed message names to the mentions', async () => {
    const orgId = 'org-imp-mention';
    const owner = clientAs(orgId);
    const channel = await owner.channels.create({ name: 'Front desk' });
    const past = pastConversation(channel.id, 'old-mention');

    const mention =
      '<span data-inline-content-type="mention" data-_id="saraa" data-full-name="Saraa">@Saraa</span>';

    await owner.conversations.import(past);
    await owner.conversations.import({
      ...past,
      refresh: true,
      messages: past.messages.map((message) =>
        message.id === 'old-mention-reply'
          ? { ...message, html: `<p>Ask ${mention}</p>` }
          : message,
      ),
    });

    const [row] = await withOrg(orgId, (tx) =>
      tx
        .select({ mentioned: conversations.mentionedUserIds })
        .from(conversations)
        .where(eq(conversations.id, 'old-mention')),
    );

    const [reply] = await withOrg(orgId, (tx) =>
      tx
        .select({ mentioned: messageRows.mentionedUserIds })
        .from(messageRows)
        .where(eq(messageRows.id, 'old-mention-reply')),
    );

    expect(row?.mentioned).toEqual(['saraa']);
    expect(reply?.mentioned).toEqual(['saraa']);
  });
});

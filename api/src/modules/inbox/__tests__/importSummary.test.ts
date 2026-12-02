import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

// Core's stand-in knows this customer.
const CUSTOMER = 'customer-88001122';

const mention = (userId: string) =>
  `<span data-inline-content-type="mention" data-_id="${userId}" data-full-name="Saraa">@Saraa</span>`;

describe('an imported conversation', () => {
  it('keeps an open conversation from a bot without starting its reply clock', async () => {
    const owner = clientAs('org-imp-open');
    const channel = await owner.channels.create({ name: 'Front desk' });

    const imported = await owner.conversations.import({
      id: 'old-open',
      channelId: channel.id,
      customerId: CUSTOMER,
      status: 'open',
      createdAt: '2025-04-01T09:00:00Z',
      messages: [
        {
          id: 'old-open-ask',
          from: 'customer',
          content: 'Hello?',
          createdAt: '2025-04-01T09:00:00Z',
        },
        {
          id: 'old-open-bot',
          from: 'team',
          content: 'We reply soon',
          createdAt: '2025-04-01T09:00:01Z',
        },
        {
          id: 'old-open-again',
          from: 'customer',
          content: 'Thanks',
          createdAt: '2025-04-01T09:01:00Z',
        },
      ],
    });

    expect(await owner.conversations.get({ id: imported.id })).toMatchObject({
      status: 'open',
      operator: 'bot',
      assigneeId: null,
      // History awaits no answer, though the customer wrote last.
      customerRespondedLast: false,
      firstRespondedAt: new Date('2025-04-01T09:00:01Z'),
      firstRespondedBy: null,
      content: 'Thanks',
      resolvedAt: null,
      waitingSince: null,
      replyDueAt: null,
    });
  });

  it('shows the message the inbox lists last, and mentions only a member wrote', async () => {
    const owner = clientAs('org-imp-ties');
    const channel = await owner.channels.create({ name: 'Front desk' });

    const imported = await owner.conversations.import({
      id: 'old-ties',
      channelId: channel.id,
      customerId: CUSTOMER,
      createdAt: '2025-05-01T09:00:00Z',
      resolvedAt: null,
      messages: [
        // Same moment: the inbox lists by date then id, in the database's order of text.
        {
          id: 'old-ties-B',
          from: 'customer',
          content: '',
          html: `<p>Ask ${mention('agent')}</p>`,
          createdAt: '2025-05-01T09:00:00Z',
        },
        {
          id: 'old-ties-a',
          from: 'team',
          userId: 'agent',
          content: '',
          html: `<p>Thanks ${mention('boss')}</p>`,
          createdAt: '2025-05-01T09:00:00Z',
        },
      ],
    });

    const { messages } = await owner.conversations.messages.list({ conversationId: imported.id });

    expect(messages.map(({ id }) => id).toSorted()).toEqual(['old-ties-B', 'old-ties-a']);
    expect(await owner.conversations.get({ id: imported.id })).toMatchObject({
      content: messages[0]?.content,
      mentionedUserIds: ['boss'],
      status: 'resolved',
      // Resolved with no date in the old inbox, so none here.
      resolvedAt: null,
    });
  });

  it('takes files only at a web address', async () => {
    const owner = clientAs('org-imp-files');
    const channel = await owner.channels.create({ name: 'Front desk' });

    await expect(
      owner.conversations.import({
        id: 'old-files',
        channelId: channel.id,
        customerId: CUSTOMER,
        createdAt: '2025-06-01T09:00:00Z',
        messages: [
          {
            id: 'old-files-ask',
            from: 'customer',
            attachments: [{ url: 'javascript:alert(1)', name: 'photo.jpg', type: 'image/jpeg' }],
            createdAt: '2025-06-01T09:00:00Z',
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('takes an id that names a live topic, and a channel the member may change', async () => {
    const owner = clientAs('org-imp-scope');
    const channel = await owner.channels.create({ name: 'Front desk' });

    const past = (id: string) => ({
      id,
      channelId: channel.id,
      customerId: CUSTOMER,
      createdAt: '2025-07-01T09:00:00Z',
      messages: [
        {
          id: `${id}-ask`,
          from: 'customer' as const,
          content: 'Hi',
          createdAt: '2025-07-01T09:00:00Z',
        },
      ],
    });

    expect(await owner.conversations.import(past('5Ab7C9d0E1f2A3b4C5d6E7f8'))).toMatchObject({
      created: true,
    });
    await expect(owner.conversations.import(past('old/one'))).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    // Import, but no channel management and not in this channel.
    const outsider = clientAs(
      'org-imp-scope',
      Object.values(PERMISSIONS).filter((permission) => permission !== PERMISSIONS.channelManage),
      'outsider',
    );

    await expect(outsider.conversations.import(past('old-outsider'))).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'No such channel',
    });
  });
});

import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import { conversationWith, serve } from './fakes.ts';
import { commentsThrough, privateReplies } from './metaComments.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const commented = commentsThrough(serve());

describe('who may send a private reply', () => {
  it('lets a channel’s member answer its conversation, and no one else', async () => {
    const { owner, integration, conversationId, commentId } = await commented('org-pr-who');
    const teammate = clientAs('org-pr-who', [PERMISSIONS.inboxView], 'teammate');
    const ask = { conversationId, commentId, message: 'Hello' };

    await expect(teammate.integrations.meta.privateReply(ask)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await owner.channels.addMembers({ id: integration.channelId, userIds: ['teammate'] });
    expect(await teammate.integrations.meta.privateReply(ask)).toMatchObject({ sent: true });
  });

  it('needs to manage integrations to answer without a conversation', async () => {
    const { calls, owner, account, commentId } = await commented('org-pr-manage');
    const ask = { accountId: account.id, commentId, message: 'Hello' };
    const teammate = clientAs('org-pr-manage', [PERMISSIONS.inboxView], 'teammate');

    await expect(teammate.integrations.meta.privateReply(ask)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(privateReplies(calls)).toHaveLength(0);
    expect(await owner.integrations.meta.privateReply(ask)).toMatchObject({ sent: true });
  });

  it('reaches no other organisation’s account', async () => {
    const { account, commentId } = await commented('org-pr-tenant');

    await expect(
      clientAs('org-pr-stranger').integrations.meta.privateReply({
        accountId: account.id,
        commentId,
        message: 'Hello',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses a comment that is not in the conversation, and a chat', async () => {
    const { owner, conversationId } = await commented('org-pr-foreign');
    const chat = await conversationWith('org-pr-foreign', 'psid-2');
    const ask = { message: 'Hello' };

    await expect(
      owner.integrations.meta.privateReply({ ...ask, conversationId, commentId: 'post-1_c1' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      owner.integrations.meta.privateReply({ ...ask, conversationId: chat }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

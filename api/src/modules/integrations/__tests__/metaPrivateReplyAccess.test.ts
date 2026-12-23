import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import * as meta from '../providers/metaGraph.ts';
import { conversationWith, runQueued, serve } from './fakes.ts';
import { commentsThrough, privateReplies } from './metaComments.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const app = serve();
const commented = commentsThrough(app);

describe('who may send a private reply', () => {
  it('stops automation when a teammate takes over during request preparation', async () => {
    const orgId = 'org-pr-takeover';
    const { calls, owner, conversationId, commentId, reply } = await commented(orgId);
    const { messages } = await owner.conversations.messages.list({ conversationId });
    const messageId = messages.find((m) => m.externalId === commentId)?.id;
    const graph = meta.graph;
    vi.spyOn(meta, 'graph').mockImplementationOnce(async (...args) => {
      await owner.conversations.setOperator({ ids: [conversationId], operator: 'person' });

      return graph(...args);
    });

    expect(
      await app.act(
        'frontline.facebook.comment_to_dm',
        {
          input: {
            phrase: 'how much is the blue one',
            message: 'Secret',
            acknowledgment: 'Check Messenger',
          },
          context: { event: { payload: { conversationId, commentId, messageId } } },
        },
        { orgId, run: 'takeover' },
      ),
    ).toMatchObject({ body: { matched: false, sent: false } });
    await runQueued();
    expect(privateReplies(calls)).toHaveLength(0);
    expect(calls.some(({ url }) => url.pathname.endsWith('/comments'))).toBe(false);
    expect(await reply()).toMatchObject({ sent: true });
  });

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

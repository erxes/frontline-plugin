import { describe, expect, it, vi } from 'vite-plus/test';
import { SEND_ATTEMPTS } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { metaPrivateReplies } from '#/db/meta.ts';
import * as meta from '../providers/metaGraph.ts';
import { conversationWith, fakeProviders, runQueued, serve } from './fakes.ts';
import { commentsThrough, metaRefusal, NOT_SENT, privateReplies } from './metaComments.ts';
import { messagingWith, said } from './metaMessaging.ts';
import { asked } from './standIns.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const app = serve();
const commented = commentsThrough(app);
const messaging = messagingWith(app.deliver);

describe('a private reply', () => {
  it('can retry interrupted preparation before dispatch', async () => {
    const { calls, reply } = await commented('org-pr-interrupted');
    vi.spyOn(meta, 'graph').mockRejectedValueOnce(new Error('Request preparation failed'));

    await expect(reply()).rejects.toThrow('Request preparation failed');
    expect(privateReplies(calls)).toHaveLength(0);
    expect(await reply()).toMatchObject({ sent: true });
    expect(privateReplies(calls)).toHaveLength(1);
  });

  it('never retries a dispatch that lost its receipt, even a day later', async () => {
    const orgId = 'org-pr-stale';
    const { calls, reply, account, commentId } = await commented(orgId);
    await withOrg(orgId, (tx) =>
      tx.insert(metaPrivateReplies).values({
        orgId,
        provider: 'facebook',
        accountId: account.id,
        commentId,
        status: 'sending',
        idempotencyKey: 'key',
        updatedAt: new Date(Date.now() - 86_400_000),
      }),
    );
    expect(await reply('Hello', 'key')).toMatchObject({ sent: false, code: 'uncertain' });
    expect(privateReplies(calls)).toHaveLength(0);
  });

  it.each(['refused', 'uncertain'] as const)(
    'replays an action after a %s acknowledgment',
    async (outcome) => {
      const orgId = `org-ack-${outcome}`;
      const { owner, calls, conversationId, commentId } = await commented(orgId);
      const { messages } = await owner.conversations.messages.list({ conversationId });
      const messageId = messages.find((m) => m.externalId === commentId)?.id;

      const run = (id: string, acknowledgment = 'Check Messenger') =>
        app.act(
          'frontline.facebook.comment_to_dm',
          {
            input: { phrase: 'how much is the blue one', message: 'Secret code', acknowledgment },
            context: { event: { payload: { conversationId, commentId, messageId } } },
          },
          { orgId, run: id },
        );

      expect(await run('original')).toMatchObject({ body: { sent: true } });
      vi.restoreAllMocks();
      const publicCalls = fakeProviders(() => (outcome === 'refused' ? metaRefusal(4) : {}));

      const attempt = await Promise.allSettled([
        runQueued(outcome === 'refused' ? SEND_ATTEMPTS : 1),
      ]);

      expect(attempt[0]?.status).toBe(outcome === 'refused' ? 'rejected' : 'fulfilled');

      expect(await run('other')).toMatchObject({ body: { sent: false } });
      expect(await run('original', 'Changed')).toMatchObject({ body: { sent: false } });
      await runQueued();
      expect(publicCalls).toHaveLength(1);

      vi.restoreAllMocks();
      const retries = fakeProviders(() => ({ id: 'public-ack' }));
      expect(await run('original')).toMatchObject({ body: { sent: true, alreadySent: true } });
      await runQueued();
      await run('original');
      await runQueued();

      expect(privateReplies(calls)).toHaveLength(1);
      expect(retries.map(({ url, body }) => [url.pathname, body])).toEqual(
        outcome === 'refused'
          ? [[`/v23.0/${commentId}/comments`, { message: '@[asid-7] Check Messenger' }]]
          : [],
      );
    },
  );

  it.each(['facebook', 'instagram'] as const)(
    'answers a %s comment once and shows in the inbox as the customer’s chat',
    async (provider) => {
      const orgId = `org-pr-${provider}`;

      const { calls, owner, reply, conversationId, commentId, recipientId } = await commented(
        orgId,
        provider,
      );

      const commenter = await owner.conversations.get({ id: conversationId });
      const sent = await reply();

      expect(
        privateReplies(calls).map(({ url, authorization, body }) => ({
          path: url.pathname,
          authorization,
          body,
        })),
      ).toEqual([
        {
          path: '/v23.0/page-1/messages',
          authorization: 'Bearer page-token-1',
          body: { recipient: { comment_id: commentId }, message: { text: 'Here is your code' } },
        },
      ]);

      const chat = await conversationWith(orgId, recipientId);
      const source = await owner.conversations.messages.list({ conversationId });
      expect(source.messages.find((item) => item.externalId === commentId)).toMatchObject({
        privateStatus: 'sent',
        privateConversationId: chat,
        privateRefusal: null,
      });
      expect(source.messages.filter((item) => item.privateStatus)).toHaveLength(1);

      expect(sent).toEqual({
        sent: true,
        alreadySent: false,
        code: null,
        metaCode: null,
        error: null,
        metaMessageId: 'm_private',
        recipientId,
        conversationId: chat,
        messageId: sent.messageId,
      });

      expect(await owner.conversations.get({ id: chat })).toMatchObject({
        customerId: commenter.customerId,
        content: 'Here is your code',
        customerRespondedLast: false,
      });

      const { messages } = await owner.conversations.messages.list({ conversationId: chat });

      expect(messages).toMatchObject([
        {
          id: sent.messageId,
          externalId: 'm_private',
          content: 'Here is your code',
          userId: `user-${orgId}`,
          customerId: null,
          deliveryStatus: 'sent',
        },
      ]);
    },
  );

  it('keeps the commenter one customer when they write back', async () => {
    const orgId = 'org-pr-merge';
    const { owner, reply, conversationId, recipientId } = await commented(orgId);
    const commenter = await owner.conversations.get({ id: conversationId });
    const { conversationId: chat } = await reply();
    const customers = asked.customers;

    await messaging('page', 'page-1', [said(recipientId, 'page-1', 'm_back', { text: 'Thanks' })]);

    expect(asked.customers).toBe(customers);
    expect(await conversationWith(orgId, recipientId)).toBe(chat);
    expect(await owner.conversations.get({ id: chat ?? '' })).toMatchObject({
      customerId: commenter.customerId,
      content: 'Thanks',
      operator: 'person',
      messageCount: 2,
    });
  });

  it('joins the chat a commenter already had, and keeps that chat’s customer', async () => {
    const orgId = 'org-pr-known';
    const { owner, reply, recipientId } = await commented(orgId);

    await messaging('page', 'page-1', [said(recipientId, 'page-1', 'm_first', { text: 'Hi' })]);

    const chat = await conversationWith(orgId, recipientId);
    const before = await owner.conversations.get({ id: chat });

    expect(await reply()).toMatchObject({ sent: true, conversationId: chat });
    expect(await owner.conversations.get({ id: chat })).toMatchObject({
      customerId: before.customerId,
      messageCount: 2,
    });
  });

  it('answers the latest comment when the member names none', async () => {
    const { calls, owner, conversationId } = await commented('org-pr-latest');

    await owner.integrations.meta.privateReply({ conversationId, message: 'Both answers' });

    expect(privateReplies(calls)[0]?.body).toMatchObject({
      recipient: { comment_id: 'post-9_c2' },
    });
  });

  it('sends nothing twice: the same request answers what it did, another is told it is taken', async () => {
    const { calls, owner, reply } = await commented('org-pr-once');
    const first = await reply('Here is your code', 'key-1');

    expect(await reply('Here is your code', 'key-1')).toEqual({ ...first, alreadySent: true });
    expect(await reply('Something else', 'key-2')).toEqual({
      ...NOT_SENT,
      code: 'already_sent',
      metaCode: null,
      error: null,
      metaMessageId: 'm_private',
      recipientId: 'psid-7',
    });

    expect(privateReplies(calls)).toHaveLength(1);

    const { messages } = await owner.conversations.messages.list({
      conversationId: first.conversationId ?? '',
    });

    expect(messages).toHaveLength(1);
  });

  it('asks Meta once when two requests race for the comment', async () => {
    const { calls, reply } = await commented('org-pr-race');

    const answers = await Promise.all([reply('One', 'key-1'), reply('Two', 'key-2')]);

    expect(privateReplies(calls)).toHaveLength(1);
    expect(answers.filter(({ sent }) => sent)).toHaveLength(1);
  });
});

import { describe, expect, it, vi } from 'vite-plus/test';
import {
  conversationWith,
  fakeProviders,
  fixture,
  runQueued,
  serve,
  signedByMeta,
} from './fakes.ts';
import { commentsThrough, metaRefusal, NOT_SENT, privateReplies } from './metaComments.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const app = serve();
const commented = commentsThrough(app);

const contextOf = (
  commentedOn: { conversationId: string; integration: { id: string }; commentId: string },
  postId?: string,
) => ({
  event: {
    entityType: 'frontline.conversation',
    entityId: commentedOn.conversationId,
    payload: {
      conversationId: commentedOn.conversationId,
      integrationId: commentedOn.integration.id,
      commentId: commentedOn.commentId,
      ...(postId && { postId }),
    },
  },
  subject: null,
});

describe('automation steps on a comment', () => {
  it('matches the second commenter, sends privately once and acknowledges the exact comment once', async () => {
    const orgId = 'org-comment-intent';

    const on = await commented(orgId, 'facebook', () => ({
      recipient_id: 'psid-8',
      message_id: 'dm-8',
    }));

    const raw = fixture('meta-feed.json')
      .replaceAll('asid-7', 'asid-8')
      .replaceAll('post-9_c', 'post-9_new')
      .replace('How much is the blue one?', ' МЭДЭЭЛЭЛ,  Авъя?! ');

    await app.deliver('/meta', raw, signedByMeta(raw));
    await runQueued();
    const conversationId = await conversationWith(orgId, 'comment:page-1_post-9:asid-8');
    const { messages } = await on.owner.conversations.messages.list({ conversationId });
    const step = 'frontline.facebook.comment_to_dm';
    const input = { message: 'Your private code', acknowledgment: 'Check Messenger' };

    const run = (commentId: string, id: string) =>
      app.act(
        step,
        {
          input,
          context: {
            event: {
              payload: {
                conversationId,
                commentId,
                messageId: messages.find((m) => m.externalId === commentId)?.id,
              },
            },
          },
        },
        { orgId, run: id },
      );

    expect(await run('post-9_new2', 'unrelated')).toMatchObject({
      status: 200,
      body: { matched: false, sent: false },
    });
    expect(privateReplies(on.calls)).toHaveLength(0);
    expect(await run('post-9_new1', 'first')).toMatchObject({
      status: 200,
      body: { matched: true, sent: true },
    });
    expect(await run('post-9_new1', 'first')).toMatchObject({ body: { alreadySent: true } });
    expect(await run('post-9_new1', 'duplicate')).toMatchObject({
      body: { sent: false, code: 'already_sent' },
    });
    await expect(
      on.owner.integrations.meta.privateReply({
        conversationId,
        commentId: 'post-9_new1',
        message: 'Manual',
      }),
    ).resolves.toMatchObject({ sent: false, code: 'already_sent' });
    await expect(
      on.owner.integrations.meta.privateReply({
        conversationId: on.conversationId,
        commentId: 'post-9_new1',
        message: 'Manual',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await runQueued();
    expect(privateReplies(on.calls).map((call) => call.body)).toEqual([
      { recipient: { comment_id: 'post-9_new1' }, message: { text: input.message } },
    ]);
    expect(
      on.calls
        .filter(({ url }) => url.pathname.endsWith('/comments'))
        .map(({ url, body }) => [url.pathname, body]),
    ).toEqual([['/v23.0/post-9_new1/comments', { message: '@[asid-8] Check Messenger' }]]);
  });

  it.each([
    ['permission', () => metaRefusal(200), 'missing_permission'],
    ['uncertain', () => ({}), 'uncertain'],
  ] as const)(
    'hands an Instagram %s failure to a person without a public reply',
    async (name, answer, code) => {
      const orgId = `org-comment-${name}`;
      const on = await commented(orgId, 'instagram', answer);
      const { conversationId, commentId } = on;
      const { messages } = await on.owner.conversations.messages.list({ conversationId });

      const body = {
        input: {
          phrase: 'is this still in stock',
          message: 'Details',
          acknowledgment: 'Check your DMs',
        },
        context: {
          event: {
            payload: {
              conversationId,
              commentId,
              messageId: messages.find((m) => m.externalId === commentId)?.id,
            },
          },
        },
      };

      expect(
        await app.act('frontline.instagram.comment_to_dm', body, { orgId, run: 'first' }),
      ).toMatchObject({ status: 200, body: { matched: true, sent: false, code } });
      expect(await on.owner.conversations.get({ id: conversationId })).toMatchObject({
        operator: 'person',
      });
      await runQueued();
      expect(privateReplies(on.calls)).toHaveLength(1);
      expect(on.calls.some(({ url }) => url.pathname.endsWith('/replies'))).toBe(false);
    },
  );

  it.each(['facebook', 'instagram'] as const)(
    'sends one %s private reply per run step',
    async (provider) => {
      const orgId = `org-pr-step-${provider}`;
      const on = await commented(orgId, provider);
      const step = `frontline.${provider}.private_reply`;
      const body = { input: { message: 'Here is your code' }, context: contextOf(on) };

      const first = await app.act(step, body, { orgId, run: 'run-1' });

      expect(first).toMatchObject({
        status: 200,
        body: { sent: true, alreadySent: false, metaMessageId: 'm_private' },
      });
      expect(await app.act(step, body, { orgId, run: 'run-1' })).toMatchObject({
        status: 200,
        body: { sent: true, alreadySent: true },
      });
      expect(await app.act(step, body, { orgId, run: 'run-2' })).toMatchObject({
        status: 200,
        body: { sent: false, code: 'already_sent' },
      });
      expect(privateReplies(on.calls)).toHaveLength(1);
    },
  );

  it('answers 200 with the reason when Meta refuses, so the flow can go on', async () => {
    const orgId = 'org-pr-step-refused';
    const on = await commented(orgId, 'facebook', () => metaRefusal(551));

    expect(
      await app.act(
        'frontline.facebook.private_reply',
        { input: { message: 'Hi', commentId: 'post-9_c2' }, context: contextOf(on) },
        { orgId, run: 'run-1' },
      ),
    ).toEqual({
      status: 200,
      body: {
        ...NOT_SENT,
        code: 'unsupported_recipient',
        metaCode: 551,
        error: 'Meta refused: Meta says 551',
      },
    });
    expect(privateReplies(on.calls)[0]?.body).toMatchObject({
      recipient: { comment_id: 'post-9_c2' },
    });
  });

  it('fails a step the run’s trigger gives no comment, or another provider’s', async () => {
    const orgId = 'org-pr-step-none';
    const on = await commented(orgId);
    const context = contextOf({ ...on, commentId: '' });
    const run = { orgId, run: 'run-1' };
    const input = { message: 'Hi' };

    expect(
      await app.act('frontline.facebook.private_reply', { input, context }, run),
    ).toMatchObject({
      status: 422,
    });
    expect(
      await app.act('frontline.instagram.private_reply', { input, context: contextOf(on) }, run),
    ).toMatchObject({ status: 422 });
    expect(privateReplies(on.calls)).toHaveLength(0);
  });

  it('reads the post a comment is under', async () => {
    const orgId = 'org-pr-step-post';
    const on = await commented(orgId);

    const post = {
      status: 200,
      body: {
        id: 'page-1_post-9',
        content: 'New blue jackets are in',
        permalink: 'https://www.facebook.com/page-1/posts/9',
        imageUrl: 'https://cdn.example.com/jacket.jpg',
        imageUrls: ['https://cdn.example.com/jacket.jpg'],
        createdAt: '2025-11-15T04:00:00+0000',
      },
    };

    const read = (input: { postId?: string }, context: ReturnType<typeof contextOf>) =>
      app.act('frontline.facebook.get_post', { input, context }, { orgId, run: 'run-1' });

    expect(await read({}, contextOf(on, 'page-1_post-9'))).toEqual(post);
    expect(await read({ postId: 'page-1_post-9' }, contextOf(on))).toEqual(post);
    expect(await read({}, contextOf(on))).toEqual(post);
    expect((await read({ postId: '../me/accounts' }, contextOf(on))).status).toBe(400);
  });

  it('reads the media an Instagram comment is under', async () => {
    const orgId = 'org-pr-step-media';
    const on = await commented(orgId, 'instagram');

    vi.restoreAllMocks();
    fakeProviders(({ url }) =>
      url.pathname === '/v23.0/media-3'
        ? {
            id: 'media-3',
            caption: 'New shoes',
            permalink: 'https://instagram.com/p/3',
            media_url: 'https://cdn.example.com/3.jpg',
            timestamp: '2025-11-15T04:00:00+0000',
          }
        : metaRefusal(100),
    );

    expect(
      await app.act(
        'frontline.instagram.get_post',
        { input: {}, context: contextOf(on, 'media-3') },
        { orgId, run: 'run-1' },
      ),
    ).toMatchObject({ status: 200, body: { id: 'media-3', content: 'New shoes' } });
  });

  it('answers the comment that started the run, not the customer’s latest', async () => {
    const orgId = 'org-pr-step-exact';
    const on = await commented(orgId);

    const { messages } = await on.owner.conversations.messages.list({
      conversationId: on.conversationId,
    });

    const answer = async (commentId: string, run: string) => {
      const messageId = messages.find(({ externalId }) => externalId === commentId)?.id;

      await app.act(
        'frontline.facebook.reply',
        {
          input: { message: `For ${commentId}` },
          context: {
            event: { payload: { conversationId: on.conversationId, messageId } },
            subject: null,
          },
        },
        { orgId, run },
      );
      await runQueued();

      return on.calls.filter(({ url }) => url.pathname.endsWith('/comments')).at(-1)?.url.pathname;
    };

    expect(await answer('post-9_c1', 'run-1')).toBe('/v23.0/post-9_c1/comments');
    expect(await answer('post-9_c2', 'run-2')).toBe('/v23.0/post-9_c2/comments');
    expect(await answer('not-in-it', 'run-3')).toBe('/v23.0/post-9_c2/comments');
  });
});

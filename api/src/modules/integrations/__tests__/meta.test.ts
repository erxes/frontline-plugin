import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { SEND_ATTEMPTS } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { clientAs } from '#/test/member.ts';
import { asked } from './standIns.ts';
import {
  conversationWith,
  fakeProviders,
  fixture,
  graphApi,
  lastPost,
  runQueued,
  serve,
  signedByMeta,
} from './fakes.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta: connected, deliver } = serve();

const eventsOf = (orgId: string) =>
  withOrg(orgId, (tx) =>
    tx.execute(sql`select type, coalesce(payload ->> 'commentId', payload ->> 'payload') as detail
      from core_events where type like 'frontline.facebook.%' order by type, seq`),
  );

describe('facebook comments and postbacks', () => {
  it('threads a person comments on a post, shows the post and answers under their comment', async () => {
    const calls = fakeProviders(graphApi);
    const { owner } = await connected('org-fb-a', 'facebook');
    const raw = fixture('meta-feed.json');

    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);
    // Meta delivers again until it hears 200; the repeat adds nothing.
    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);
    // A job copies the comment's photo off Meta's CDN once Meta has its answer.
    await runQueued();

    const threadId = await conversationWith('org-fb-a', 'comment:page-1_post-9:asid-7');
    const { messages } = await owner.conversations.messages.list({ conversationId: threadId });

    // Newest first; the page's own comment and the like are left out.
    expect(
      messages.map(({ content, attachments, externalId }) => ({
        content,
        attachments,
        externalId,
      })),
    ).toEqual([
      {
        content: 'And in size M?',
        // Meta's link expires, so the photo is kept in core.
        attachments: [
          {
            url: '/core/v1/files/file-size-jpg/download',
            name: 'size.jpg',
            type: 'image/jpeg',
            size: 4,
          },
        ],
        externalId: 'post-9_c2',
      },
      { content: 'How much is the blue one?', attachments: [], externalId: 'post-9_c1' },
    ]);

    expect(await owner.integrations.meta.posts.get({ conversationId: threadId })).toEqual({
      id: 'page-1_post-9',
      content: 'New blue jackets are in',
      permalink: 'https://www.facebook.com/page-1/posts/9',
      imageUrl: 'https://cdn.example.com/jacket.jpg',
      createdAt: '2025-11-15T04:00:00+0000',
    });

    await owner.conversations.messages.create({
      conversationId: threadId,
      content: 'It is 120,000₮',
    });
    await runQueued();

    expect(lastPost(calls)).toMatchObject({
      url: new URL('https://graph.facebook.com/v23.0/post-9_c2/comments'),
      authorization: 'Bearer page-token-1',
      body: { message: '@[asid-7] It is 120,000₮' },
    });

    // A deleted comment must not redirect the reply to another comment.
    const retried = fakeProviders((call) =>
      call.url.pathname.endsWith('post-9_c1/comments')
        ? Response.json({ error: { message: 'Object does not exist' } }, { status: 400 })
        : { id: 'reply-sold-out' },
    );

    await owner.conversations.messages.create({
      conversationId: threadId,
      content: 'Blue is sold out',
      replyToId: messages[1]?.id ?? null,
    });
    await expect(runQueued(SEND_ATTEMPTS)).rejects.toThrow('Object does not exist');
    expect(retried.map(({ url }) => url.pathname)).toEqual(['/v23.0/post-9_c1/comments']);
    expect(
      (await owner.conversations.messages.list({ conversationId: threadId })).messages[0],
    ).toMatchObject({
      content: 'Blue is sold out',
      deliveryStatus: 'failed',
    });

    const chatId = await conversationWith('org-fb-a', 'psid-2');
    const chat = await owner.conversations.messages.list({ conversationId: chatId });

    // A tapped button and a quick reply read as what the customer chose.
    expect(chat.messages.map(({ content }) => content)).toEqual(['Yes', 'Opening hours']);
    expect(await owner.integrations.meta.posts.get({ conversationId: chatId })).toBeNull();

    // Each new message once, for automations to start from, with the comment or the payload.
    expect((await eventsOf('org-fb-a')).rows).toEqual([
      { type: 'frontline.facebook.comment_received', detail: 'post-9_c1' },
      { type: 'frontline.facebook.comment_received', detail: 'post-9_c2' },
      { type: 'frontline.facebook.message_received', detail: '{"botId":"bot-1","menuId":"hours"}' },
      { type: 'frontline.facebook.message_received', detail: 'CONFIRM' },
    ]);
  });

  it('lists the page’s posts and publishes one', async () => {
    const calls = fakeProviders(graphApi);
    const { owner, account } = await connected('org-fb-c', 'facebook');

    expect(await owner.integrations.meta.posts.list({ accountId: account.id })).toMatchObject({
      posts: [{ id: 'page-1_post-9', content: 'New blue jackets are in' }],
      next: 'cursor-2',
    });

    expect(
      await owner.integrations.meta.posts.create({
        accountId: account.id,
        message: 'Open on Sunday',
        link: 'https://shop.example.com/hours',
      }),
    ).toEqual({ id: 'page-1_post-new' });
    expect(lastPost(calls)).toMatchObject({
      url: new URL('https://graph.facebook.com/v23.0/page-1/feed'),
      body: { message: 'Open on Sunday', link: 'https://shop.example.com/hours' },
    });

    await expect(
      owner.integrations.meta.posts.create({ accountId: account.id, message: 'refused' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Meta refused: Invalid parameter' });
  });

  it('comments under a post on the page and under media on Instagram', async () => {
    const calls = fakeProviders(graphApi);
    const { owner, account } = await connected('org-fb-d', 'facebook');

    expect(
      await owner.integrations.meta.posts.comment({
        accountId: account.id,
        postId: 'page-1_post-9',
        message: 'In all stores from Monday',
      }),
    ).toEqual({ id: 'reply-to-page-1_post-9' });
    expect(lastPost(calls)).toMatchObject({
      url: new URL('https://graph.facebook.com/v23.0/page-1_post-9/comments'),
      authorization: 'Bearer page-token-1',
      body: { message: 'In all stores from Monday' },
    });

    const ig = await connected('org-ig-d', 'instagram');

    await ig.owner.integrations.meta.posts.comment({
      accountId: ig.account.id,
      postId: 'media-3',
      message: 'Sizes run small',
    });

    expect(lastPost(calls)).toMatchObject({
      url: new URL('https://graph.facebook.com/v23.0/media-3/comments'),
      body: { message: 'Sizes run small' },
    });

    await expect(
      owner.integrations.meta.posts.comment({
        accountId: account.id,
        postId: 'page-1_post-9',
        message: 'refused',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Meta refused: Invalid parameter' });
  });
});

describe('instagram comments', () => {
  it('threads comments on media, keeps a story reply and answers in the thread', async () => {
    const calls = fakeProviders(graphApi);
    const { owner } = await connected('org-ig-a', 'instagram');
    const raw = fixture('instagram-comments.json');

    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);

    const threadId = await conversationWith('org-ig-a', 'comment:media-3:igsid-5');

    await owner.conversations.messages.create({
      conversationId: threadId,
      content: 'Yes, all sizes',
    });
    await runQueued();

    expect(lastPost(calls)).toMatchObject({
      url: new URL('https://graph.facebook.com/v23.0/ig-c1/replies'),
      body: { message: 'Yes, all sizes' },
    });

    const storyId = await conversationWith('org-ig-a', 'igsid-6');
    const { messages } = await owner.conversations.messages.list({ conversationId: storyId });

    // The deleted message is left out.
    expect(messages.map(({ content, attachments }) => ({ content, attachments }))).toEqual([
      {
        content: 'Love this!',
        // The story's link had expired before the copy, so the message keeps the link.
        attachments: [
          {
            url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=story-1&signature=expired',
            name: 'story',
            type: 'story',
          },
        ],
      },
    ]);
    // Instagram's messages carry only the sender's id; their name comes from Instagram's profile.
    expect(asked.created).toContainEqual(
      expect.objectContaining({ firstName: 'Saraa', source: 'instagram' }),
    );
    // Their picture's link had expired too, so they keep no avatar, and the job doesn't retry.
    await runQueued();
    expect(asked.jobs).toEqual([]);

    const story = (await owner.conversations.list({})).conversations.find(
      (conversation) => conversation.id === storyId,
    );

    expect(asked.avatars.has(story?.customerId ?? '')).toBe(false);
    expect((await clientAs('org-ig-b').conversations.list({})).totalCount).toBe(0);
  });
});


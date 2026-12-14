import { z } from 'zod';
import {
  type coreClient,
  expect,
  expectAccessible,
  INBOX,
  messengerIn,
  pluginApi,
  test,
  unique,
  visitorOf,
} from './fixtures.ts';
import type { APIRequestContext, Locator, Page } from '@playwright/test';

const Envelope = z.looseObject({ json: z.unknown() });
const RecordValue = z.record(z.string(), z.unknown());

const Pixel =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

type PostThread = {
  api: ReturnType<typeof coreClient>;
  page: Page;
  plugin: string;
  request: APIRequestContext;
  includePost?: boolean;
  instagram?: boolean;
};

const mockFacebookPost = async (
  page: Page,
  conversationId: string,
  postId: string,
  postText: string,
  externalId: string,
  includePost: boolean,
  instagram: boolean,
) => {
  const kind = instagram ? 'instagram' : 'facebook-post';
  await page.route('**/rpc/**', async (route) => {
    const path = new URL(route.request().url()).pathname;

    if (path.endsWith('/integrations/meta/posts/get')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          json: includePost
            ? {
                id: postId,
                content: postText,
                permalink: 'https://www.facebook.com/shop/posts/example',
                imageUrl: Pixel,
                createdAt: '2026-12-01T10:00:00.000Z',
              }
            : null,
        }),
      });

      return;
    }

    if (path.endsWith('/conversations/messages/list')) {
      const response = await route.fetch();
      const envelope = Envelope.parse(await response.json());
      const data = RecordValue.parse(envelope.json);

      const rows = z.array(RecordValue).parse(data.messages);

      const messages = rows.map((message, index) =>
        message.conversationId === conversationId && message.customerId
          ? {
              ...message,
              externalId: instagram && rows.length === 1 ? null : `comment-${rows.length - index}`,
            }
          : message,
      );

      await route.fulfill({
        response,
        body: JSON.stringify({ ...envelope, json: { ...data, messages } }),
      });

      return;
    }

    if (!path.endsWith('/conversations/get') && !path.endsWith('/conversations/list')) {
      await route.continue();

      return;
    }

    const response = await route.fetch();
    const envelope = Envelope.parse(await response.json());
    const data = RecordValue.parse(envelope.json);

    if (path.endsWith('/conversations/get')) {
      const current = RecordValue.parse(data);

      const json =
        current.id === conversationId ? commentConversation(current, externalId, kind) : current;

      await route.fulfill({ response, body: JSON.stringify({ ...envelope, json }) });

      return;
    }

    const conversations = z.array(z.unknown()).parse(data.conversations);

    const rows = conversations.map((item) => {
      const row = RecordValue.parse(item);

      return row.id === conversationId ? commentConversation(row, externalId, kind) : item;
    });

    await route.fulfill({
      response,
      body: JSON.stringify({ ...envelope, json: { ...data, conversations: rows } }),
    });
  });
};

const commentConversation = (
  conversation: Record<string, unknown>,
  externalId: string,
  kind: string,
) => ({
  ...conversation,
  kind,
  integrationName: 'Example Facebook Page',
  externalId,
});

const prepareFacebookPostThread = async ({
  api,
  page,
  plugin,
  request,
  includePost = true,
  instagram = false,
}: PostThread) => {
  const key = await messengerIn(await pluginApi(api, request), {});
  const suffix = unique();
  const customerName = `Naraa ${suffix}`;
  const postText = `The new collection has arrived ${suffix}`;
  const commentText = `Do you have this in blue ${suffix}`;

  const visitor = await visitorOf(request, plugin, key, {
    email: `naraa-${suffix}@e2e.test`,
    firstName: customerName,
  });

  const conversationId = await visitor.write(commentText);
  const postId = `post-${suffix}`;
  const externalId = `comment:${postId}:person-${suffix}`;

  await mockFacebookPost(
    page,
    conversationId,
    postId,
    postText,
    externalId,
    includePost,
    instagram,
  );
  await page.goto(`${INBOX}?conversationId=${conversationId}`);

  return {
    conversationId,
    commentText,
    visitor,
    customerName,
    postText,
    preview: page.getByRole('region', { name: 'Facebook post preview' }),
    thread: page.getByRole('list', { name: 'Messages' }),
    row: page
      .getByRole('list', { name: 'Conversations' })
      .getByRole('button', { name: new RegExp(customerName) }),
  };
};

const expectFacebookComment = async (thread: Locator, name: string) => {
  const comment = thread.getByRole('article').first();

  await expect(comment).toContainText(name);
  await expect(comment).toContainText('Comment');
  await expect(comment.getByRole('button', { name: 'Like' })).toBeDisabled();
  await expect(comment.getByRole('button', { name: 'Hide' })).toBeDisabled();
  await expect(comment.getByRole('button', { name: 'Delete' })).toBeDisabled();
};

test('a Facebook Post thread shows its parent, comment actions and the reply box', async ({
  api,
  page,
  plugin,
  request,
}) => {
  const post = await prepareFacebookPostThread({ api, page, plugin, request });
  const { conversationId, commentText, customerName, postText, preview, thread, row } = post;

  await expect(row).toContainText(postText);
  await expect(preview).toContainText('Example Facebook Page');
  await expect(preview).toContainText(postText);
  await expect(page.getByText('Comments on this post')).toBeVisible();
  await expectFacebookComment(thread, customerName);
  await expectAccessible(page, preview);

  await preview.getByRole('button', { name: 'Collapse post' }).click();
  await expect(preview.getByRole('button', { name: 'Expand post' })).toBeVisible();
  await expect(preview).toContainText(postText);
  await preview.getByRole('button', { name: 'Expand post' }).click();
  await preview.getByRole('button', { name: 'View larger Facebook post image' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  await expect(page.getByRole('tab', { name: 'Public reply' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByText('Everyone who can see this post')).toBeVisible();
  await page.getByRole('textbox', { name: 'Reply' }).fill('Public answer');
  await expect(page.getByRole('button', { name: 'Post publicly' })).toBeEnabled();
  await thread.getByRole('button', { name: 'Reply privately' }).click();
  const audience = page.getByText('Only this person on Messenger');
  await expect(audience).toBeVisible();
  await expect(audience.locator('..')).toContainText(customerName);
  await expect(audience.locator('..')).toContainText(commentText);
  const privateBox = page.getByRole('textbox', { name: 'Private message' });
  await expect(privateBox).toHaveValue('');
  await privateBox.fill('Private answer');
  await page.getByRole('tab', { name: 'Internal note' }).click();
  await expect(page.getByRole('button', { name: 'Add note' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Internal note' }).fill('For our team');
  await page.getByRole('tab', { name: 'Public reply' }).click();
  await expect(page.getByRole('textbox', { name: 'Reply' })).toHaveText('Public answer');
  await expect(page.getByRole('button', { name: 'Post publicly' })).toBeEnabled();
  await page.getByRole('tab', { name: 'Private message' }).click();
  await expect(privateBox).toHaveValue('Private answer');
  await expect(audience).toBeVisible();
  await expectAccessible(page, page.locator('[data-composer]'));
  const sends: unknown[] = [];
  await page.route('**/rpc/integrations/meta/privateReply', async (route) => {
    sends.push(Envelope.parse(route.request().postDataJSON()).json);
    await route.fulfill({ json: { json: { sent: true, conversationId: 'private-chat' } } });
  });
  await page.getByRole('button', { name: 'Send privately' }).click();
  await expect(page.getByText('Sent privately')).toBeVisible();
  expect(sends).toEqual([{ conversationId, commentId: 'comment-1', message: 'Private answer' }]);
  await expect(page.getByRole('button', { name: 'Open private chat' })).toBeVisible();
  await expect(thread).not.toContainText('Private answer');
});

test('Instagram keeps each private draft on its comment and never posts an uncertain reply', async ({
  api,
  page,
  plugin,
  request,
}) => {
  const { conversationId, thread, visitor } = await prepareFacebookPostThread({
    api,
    page,
    plugin,
    request,
    instagram: true,
  });

  await expect(page.getByText('Select a customer comment to reply.')).toBeVisible();
  await visitor.write('Another question', conversationId);
  await expect(thread.getByRole('button', { name: 'Reply privately' })).toHaveCount(2);
  await expect(page.getByText('Everyone who can see this post').locator('..')).toContainText(
    'Another question',
  );
  const sends: unknown[] = [];
  await page.route('**/rpc/integrations/meta/privateReply', async (route) => {
    sends.push(Envelope.parse(route.request().postDataJSON()).json);
    await route.fulfill({ json: { json: { sent: false, code: 'uncertain' } } });
  });
  const actions = thread.getByRole('button', { name: 'Reply privately' });
  const box = page.getByRole('textbox', { name: 'Private message' });
  await actions.first().click();
  await expect(page.getByText('Only this person on Instagram')).toBeVisible();
  await box.fill('Private details');
  await actions.last().click();
  await expect(box).toHaveValue('');
  await box.fill('Other details');
  await actions.first().click();
  await expect(box).toHaveValue('Private details');
  await visitor.write('One more thing', conversationId);
  await expect(thread).toContainText('One more thing');
  await expect(box).toHaveValue('Private details');
  const send = page.getByRole('button', { name: 'Send privately' });
  await send.click();
  await expect(page.getByText(/Delivery unconfirmed/)).toBeVisible();
  await expect(send).toBeDisabled();
  await expect(box).toHaveValue('Private details');
  expect(sends).toEqual([{ conversationId, commentId: 'comment-1', message: 'Private details' }]);
  await page.getByRole('tab', { name: 'Public reply' }).click();
  await expect(page.getByRole('button', { name: 'Post publicly' })).toBeDisabled();
  await expect(thread).not.toContainText('Private details');
});

test('a deleted Facebook post shows an unavailable fallback', async ({
  api,
  page,
  plugin,
  request,
}) => {
  const { preview } = await prepareFacebookPostThread({
    api,
    page,
    plugin,
    request,
    includePost: false,
  });

  await expect(preview).toContainText('Post unavailable');
  await expectAccessible(page, preview);
});

test('a member without inbox access cannot open a Facebook Post conversation', async ({
  api,
  plugin,
  request,
  newMember,
}) => {
  const key = await messengerIn(await pluginApi(api, request), {});
  const visitor = await visitorOf(request, plugin, key);
  const conversationId = await visitor.write(`A comment ${unique()}`);
  const outsider = await newMember(['frontline.channel.view']);

  await outsider.page.goto(`${INBOX}?conversationId=${conversationId}`);

  const refusal = outsider.page.getByText('You need the frontline.inbox.view permission');

  await expect(refusal).toBeVisible();
  await expect(outsider.page.getByRole('region', { name: 'Facebook post preview' })).toHaveCount(0);
  await expectAccessible(outsider.page, refusal);
});

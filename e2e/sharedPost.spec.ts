import { z } from 'zod';
import {
  expect,
  expectAccessible,
  INBOX,
  messengerIn,
  pluginApi,
  test,
  unique,
  visitorOf,
} from './fixtures.ts';

const Listed = z.looseObject({
  json: z.looseObject({ messages: z.array(z.record(z.string(), z.unknown())) }),
});

const PICTURE = 'http://localhost:8080/shared-post.svg';

test("a member reads a shared post's text under its picture", async ({
  api,
  page,
  plugin,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const key = await messengerIn(rpc, {});
  const visitor = await visitorOf(request, plugin, key);
  const conversationId = await visitor.write(`Is this in stock ${unique()}?`);
  const caption = `New shoes are in!\n\n${'Every size, in black and white. '.repeat(12)}\n\nWant a pair? Write here`;

  await page.route(PICTURE, (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#94a3b8"/><circle cx="320" cy="240" r="120" fill="#f8fafc"/></svg>',
    }),
  );
  await page.route('**/rpc/conversations/messages/list', async (route) => {
    const { json, ...rest } = Listed.parse(await (await route.fetch()).json());

    const file = {
      url: PICTURE,
      name: 'New shoes are in!',
      type: 'image/svg+xml',
      size: 4,
      caption,
    };

    await route.fulfill({
      json: {
        ...rest,
        json: {
          ...json,
          messages: json.messages.map((message) => ({ ...message, attachments: [file] })),
        },
      },
    });
  });

  await page.goto(`${INBOX}?conversationId=${conversationId}`);

  const messages = page.getByRole('list', { name: 'Messages' });

  await expect(messages.getByRole('img', { name: 'New shoes are in!' })).toBeVisible();
  await expect(messages.getByText('New shoes are in!')).toBeVisible();
  await messages.getByRole('button', { name: 'See more' }).click();

  const less = messages.getByRole('button', { name: 'See less' });

  await expect(less).toBeVisible();
  await messages.getByText('Want a pair? Write here').scrollIntoViewIfNeeded();
  await expectAccessible(page, less);
});

import type { Locator, Page } from '@playwright/test';
import {
  addMessenger,
  createChannel,
  expect,
  filterBy,
  Id,
  INBOX,
  messengerIn,
  OWNER,
  pluginApi,
  test,
  unique,
  visitorOf,
} from './fixtures.ts';

/** Where a control starts from the left of the page, to check the order of a row. */
const left = async (control: Locator) => (await control.boundingBox())?.x ?? Number.NaN;

/** The inbox narrowed by its search, which lives in the address. */
const search = (page: Page, value: string, status?: string) => {
  const advanced = status
    ? JSON.stringify({
        match: 'all',
        rules: [{ path: 'subject.status', op: 'in', value: [status] }],
      })
    : undefined;

  return page.goto(
    `${INBOX}?${new URLSearchParams({ searchValue: value, ...(advanced && { advanced }) })}`,
  );
};

test('a member finds a customer by email, then tags, resolves and assigns their conversations together', async ({
  api,
  page,
  plugin,
  request,
  newMember,
}) => {
  const teammate = await newMember(['frontline.inbox.view', 'frontline.inbox.view_all']);
  const outsider = await newMember(['frontline.inbox.view', 'frontline.inbox.view_all']);
  const rpc = await pluginApi(api, request);
  const channel = await rpc('channels/create', { name: unique(), memberIds: [teammate.id] }, Id);
  const suffix = unique();
  const name = `Grace ${suffix}`;
  const email = `grace-${suffix}@e2e.test`;
  const tag = `Returns ${suffix}`;

  const key = await messengerIn(rpc, {}, channel.id);
  const grace = await visitorOf(request, plugin, key, { email, firstName: name });

  await grace.write(`Wrong size ${suffix}`);
  await grace.write(`Late refund ${suffix}`);
  await (await visitorOf(request, plugin, key)).write(`Another visitor ${suffix}`);

  // The search matches the customer's email through core, so only Grace's two show.
  const conversations = page.getByRole('list', { name: 'Conversations' });
  const picks = conversations.getByRole('checkbox', { name: `Select ${name}` });

  await search(page, email);
  await expect(conversations.getByRole('listitem')).toHaveCount(2);

  // Picked rows get the bar: a tag made in its picker lands on both.
  await picks.nth(0).click();
  await picks.nth(1).click();
  await expect(page.getByText('2 selected')).toBeVisible();
  await page.getByRole('button', { name: 'Tag', exact: true }).click();
  await page.getByPlaceholder('Search tags').fill(tag);
  await page.getByRole('button', { name: `Create tag: ${tag}` }).click();
  await page.keyboard.press('Escape');

  // The teammate in the channel finds the tag on each.
  await search(teammate.page, email);

  for (const content of [`Wrong size ${suffix}`, `Late refund ${suffix}`]) {
    await teammate.page
      .getByRole('list', { name: 'Conversations' })
      .getByRole('button', { name: new RegExp(content) })
      .click();
    await expect(
      teammate.page.getByRole('region', { name: 'Conversation' }).locator('header'),
    ).toContainText(tag);
  }

  // Resolve takes both out of the list; the status filter shows them resolved.
  await page.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(conversations.getByRole('listitem')).toHaveCount(0);
  await search(page, email, 'resolved');
  await expect(conversations.getByRole('listitem')).toHaveCount(2);

  // A member outside the channel finds none of them.
  await search(outsider.page, email);
  await expect(outsider.page.getByText('No results found')).toBeVisible();

  // Select all picks both, and they go to the teammate in one go.
  const header = page.getByRole('region', { name: 'Conversation' }).locator('header');

  await page.getByRole('checkbox', { name: 'Select all conversations' }).click();
  await expect(page.getByText('2 selected')).toBeVisible();
  await page.getByRole('button', { name: 'Assign', exact: true }).click();
  await page.getByRole('option', { name: teammate.fullName }).click();

  for (const content of [`Wrong size ${suffix}`, `Late refund ${suffix}`]) {
    await conversations.getByRole('button', { name: new RegExp(content) }).click();
    await expect(header.getByRole('button', { name: teammate.fullName })).toBeVisible();
  }
});

test('a member assigns, tags, pins, filters and resolves a conversation', async ({
  page,
  plugin,
  request,
}) => {
  const channel = await createChannel(page);
  const late = `My order ${unique()} is late`;
  const tag = `Shipping ${unique()}`;
  const visitor = await visitorOf(request, plugin, await addMessenger(page, channel));

  await visitor.write(late);
  await page.goto(INBOX);

  const conversations = page.getByRole('list', { name: 'Conversations' });
  const thread = page.getByRole('list', { name: 'Messages' });
  const row = conversations.getByRole('button', { name: new RegExp(late) });

  await row.click();
  await expect(thread.getByRole('article', { name: 'Message' })).toContainText(late);

  // Assign it, tag it with a tag made in the picker, and pin its first message above the thread.
  const fullName = `${OWNER.firstName} ${OWNER.lastName}`;
  const header = page.getByRole('region', { name: 'Conversation' }).locator('header');

  await header.getByRole('button', { name: 'Assign', exact: true }).click();
  await page.getByRole('option', { name: fullName }).click();
  await expect(header.getByRole('button', { name: fullName })).toBeVisible();
  await page.getByRole('button', { name: 'Add tags' }).click();
  await page.getByPlaceholder('Search tags').fill(tag);
  await page.getByRole('button', { name: `Create tag: ${tag}` }).click();
  await page.keyboard.press('Escape');
  await expect(header).toContainText(tag);

  // The header is one row, as the old inbox's was: the assignee, then the tags, then Resolve.
  // The assignee's button holds more than their name, and the tags' button names its tags after
  // Edit tags, so both match by part of their names.
  const assignee = header.getByRole('button', { name: fullName });
  const tags = header.getByRole('button', { name: /^Edit tags/ });
  const resolve = header.getByRole('button', { name: 'Resolve', exact: true });

  expect(await left(assignee)).toBeLessThan(await left(tags));
  expect(await left(tags)).toBeLessThan(await left(resolve));

  const first = thread.getByRole('article', { name: 'Message' }).first();

  await first.hover();
  await first.getByRole('button', { name: 'Pin' }).click();

  const pinned = page.getByRole('region', { name: 'Pinned messages' });

  await expect(pinned).toContainText(late);
  // The bar goes to the message, and unpins it.
  await pinned.getByRole('button', { name: new RegExp(late) }).click();
  await expect(first).toBeInViewport();
  await pinned.getByRole('button', { name: 'Unpin' }).click();
  await expect(pinned).toBeHidden();

  // The filters find it by its channel, assignee and tag.
  await filterBy(page, 'Channel', channel);
  await filterBy(page, 'Assignee', fullName);
  await filterBy(page, 'Tags', tag);
  await expect(conversations.getByRole('listitem')).toHaveCount(1);
  await expect(row).toBeVisible();

  // Resolved conversations leave the list until the status filter asks for them.
  await page.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reopen', exact: true })).toBeVisible();
  await page.reload();
  await expect(row).toBeHidden();
  await filterBy(page, 'Status', 'Resolved');
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: 'Reopen', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resolve', exact: true })).toBeVisible();
});

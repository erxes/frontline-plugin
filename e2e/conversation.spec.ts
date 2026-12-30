import type { Locator } from '@playwright/test';
import { z } from 'zod';
import {
  addMessenger,
  createChannel,
  expect,
  Id,
  INBOX,
  messengerIn,
  pick,
  pluginApi,
  recordPanel,
  test,
  unique,
  visitorOf,
} from './fixtures.ts';

/** Types `day` into the date field as a person does, closes the calendar its click opened and leaves. */
const typeDay = async (field: Locator, day: string) => {
  await field.click();
  await field.pressSequentially(day);
  await field.press('Escape');
  await field.press('Tab');
};

test('a member makes a ticket from the open conversation, which shows it and which it links back to', async ({
  api,
  page,
  plugin,
  request,
  newMember,
}) => {
  // The teammate answers the inbox but can't file tickets.
  const teammate = await newMember(['frontline.inbox.view', 'frontline.inbox.view_all']);
  const rpc = await pluginApi(api, request);
  const channel = { name: `Support ${unique()}`, memberIds: [teammate.id] };
  const { id: channelId } = await rpc('channels/create', channel, Id);
  const pipeline = `Returns ${unique()}`;
  await rpc('pipelines/create', { channelId, name: pipeline }, Id);
  const key = await messengerIn(rpc, {}, channelId);
  const panel = recordPanel(page);
  const suffix = unique();
  const name = `Ada ${suffix}`;
  const question = `Where is my parcel ${suffix}`;

  const visitor = await visitorOf(request, plugin, key, {
    email: `ada-${suffix}@e2e.test`,
    firstName: name,
  });

  await visitor.write(`Hello ${suffix}`);

  const conversationId = await visitor.write(`  ${question}  `);
  const header = page.getByRole('region', { name: 'Conversation' }).locator('header');

  // The draft starts with the customer, their latest message as its name and the channel's one
  // pipeline.
  await page.goto(`${INBOX}?conversationId=${conversationId}`);
  await header.getByRole('button', { name: 'Create ticket' }).click();
  await expect(panel.getByLabel('Name')).toHaveValue(question);
  await expect(panel.getByText(name)).toBeVisible();
  await expect(panel.getByRole('combobox', { name: 'Pipeline' })).toContainText(pipeline);

  // A target date before the start date isn't taken.
  const start = panel.getByRole('textbox', { name: 'Start date' });
  const target = panel.getByRole('textbox', { name: 'Target date' });

  await typeDay(start, '2026-11-05');
  await expect(start).not.toHaveValue('');
  await typeDay(target, '2026-11-03');
  await expect(target).toHaveValue('');
  await typeDay(target, '2026-11-09');
  await expect(target).not.toHaveValue('');
  await panel.getByRole('button', { name: 'Create ticket' }).click();
  await expect(panel.getByRole('button', { name: `Name ${question}` })).toBeVisible();

  // The header counts the conversation's tickets and lists them; one opens in core's panel and
  // links back.
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(panel).toBeHidden();
  await header.getByRole('button', { name: 'Tickets: 1' }).click();
  await page.getByRole('button', { name: `Open ticket ${question}` }).click();
  await expect(panel.getByRole('button', { name: `Name ${question}` })).toBeVisible();
  await panel.getByRole('link', { name: 'Open in the inbox', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`conversationId=${conversationId}`));
  await expect(page.getByRole('list', { name: 'Messages' })).toContainText(question);

  // The teammate reads the conversation but can't make a ticket from it.
  await teammate.page.goto(`${INBOX}?conversationId=${conversationId}`);
  await expect(teammate.page.getByRole('list', { name: 'Messages' })).toContainText(question);
  await expect(teammate.page.getByRole('button', { name: 'Create ticket' })).toBeHidden();
});

test("a customer's Conversations tab counts them by status, assignee, source and tag, in the member's channels", async ({
  api,
  page,
  plugin,
  request,
  newMember,
}) => {
  // The teammate reads the inbox and customers but is in no channel.
  const teammate = await newMember([
    'frontline.inbox.view',
    'frontline.inbox.view_all',
    'contacts.view',
  ]);

  const rpc = await pluginApi(api, request);
  const suffix = unique();
  const tag = `Refund ${suffix}`;
  const { id: tagId } = await rpc('tags/create', { type: 'conversation', name: tag }, Id);

  const visitor = await visitorOf(request, plugin, await messengerIn(rpc, {}), {
    email: `dulma-${suffix}@e2e.test`,
    firstName: `Dulma ${suffix}`,
  });

  const conversationId = await visitor.write(`Where is my refund ${suffix}`);

  await rpc('conversations/setTags', { ids: [conversationId], tagIds: [tagId] }, z.unknown());

  const { customerId } = await rpc(
    'conversations/get',
    { id: conversationId },
    z.object({ customerId: z.string() }),
  );

  // The customer's own page opens on the tab its address names.
  const path = `/contacts/customers/${customerId}?tab=frontline_ui:conversations`;
  const panel = page.getByRole('tabpanel', { name: 'Conversations' });

  await page.goto(path);
  await expect(panel.getByRole('heading', { name: 'Progress' })).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Assignee' })).toContainText('Unassigned');

  // Core's page loads none of Frontline's own pages, so the bar's colour comes with the tab.
  const bar = panel.getByRole('button', { name: 'New: 1, Open: 0, Resolved: 0' });

  await expect(bar).toBeVisible();
  await expect(bar.locator('span').last()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

  // Resolving it moves every count.
  await rpc(
    'conversations/setStatus',
    { ids: [conversationId], status: 'resolved' },
    z.array(z.unknown()),
  );
  await page.reload();
  await panel.getByRole('button', { name: 'Tag', exact: true }).click();
  await expect(panel.getByRole('list', { name: 'Tag' })).toContainText(tag);
  await expect(panel.getByRole('list', { name: 'Tag' })).toContainText('100% of 1 resolved');
  await panel.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(panel.getByRole('list', { name: 'Source' })).toContainText('Messenger');

  // It started today, so yesterday has none.
  await pick(page, panel.getByRole('combobox', { name: 'Period' }), 'Yesterday');
  await expect(panel.getByText('No conversations in this period.')).toBeVisible();
  await pick(page, panel.getByRole('combobox', { name: 'Period' }), 'All time');
  await expect(panel.getByRole('list', { name: 'Source' })).toBeVisible();

  // One outside the channel learns nothing of it.
  const theirs = teammate.page.getByRole('tabpanel', { name: 'Conversations' });

  await teammate.page.goto(path);
  await expect(theirs.getByText('No conversations yet')).toBeVisible();
  await expect(theirs.getByRole('heading', { name: 'Progress' })).toBeHidden();
});

test('a conversation opens on its own page with its customer and status, resolves from its menu, and shows its properties', async ({
  page,
  plugin,
  request,
  newMember,
}) => {
  const channel = await createChannel(page);
  const suffix = unique();
  const name = `Bat ${suffix}`;

  await page.goto(INBOX);
  // Without a mailbox in a channel there is no mail to write.
  await expect(page.getByRole('button', { name: 'New mail' })).toBeHidden();

  const key = await addMessenger(page, channel);

  const visitor = await visitorOf(request, plugin, key, {
    email: `bat-${suffix}@e2e.test`,
    firstName: name,
  });

  const conversationId = await visitor.write(`Is the shop open on Sunday ${suffix}`);
  const path = `${INBOX}/conversations/${conversationId}`;

  await page.goto(path);
  await expect(page.getByText(name).first()).toBeVisible();
  await expect(page.getByText('New', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Conversation actions' }).click();
  await page.getByRole('option', { name: 'Resolve' }).click();
  await expect(page.getByText('Resolved', { exact: true })).toBeVisible();

  // Its page has the Data Extensions fields core keeps; the inbox shows the customer in core's
  // panel instead.
  await page.getByRole('tab', { name: 'Fields' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Fields' })).toBeVisible();

  await page.getByRole('link', { name: /Open in the inbox/ }).click();
  await expect(page).toHaveURL(new RegExp(`conversationId=${conversationId}`));

  // A member without the inbox permission reads none of it.
  const outsider = await newMember(['frontline.channel.view']);

  await outsider.page.goto(path);
  await expect(
    outsider.page.getByText('You need the frontline.inbox.view permission').first(),
  ).toBeVisible();
  await expect(outsider.page.getByText(name)).toBeHidden();
});

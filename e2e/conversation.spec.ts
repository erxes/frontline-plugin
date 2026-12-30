import type { Locator } from '@playwright/test';
import {
  addMessenger,
  createChannel,
  expect,
  Id,
  INBOX,
  messengerIn,
  pluginApi,
  recordPanel,
  recordTitle,
  test,
  unique,
  visitorOf,
} from './fixtures.ts';

/** Opens the date field and types `day` as a person does. The calendar closes once a day is taken. */
const typeDay = async (field: Locator, day: string) => {
  const calendar = field.page().getByRole('dialog').getByRole('textbox');

  await field.click();
  await calendar.pressSequentially(day);

  return calendar;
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

  const start = panel.getByRole('button', { name: /^Start date/ });
  const target = panel.getByRole('button', { name: /^Target date/ });

  await panel.getByText('More details').click();
  await expect(await typeDay(start, '2026-11-05')).toBeHidden();
  await expect(start).toContainText('5');

  // A target date before the start date isn't taken: the calendar stays open for another.
  const refused = await typeDay(target, '2026-11-03');
  await refused.press('Enter');
  await expect(target).toContainText('Set a date');
  await refused.press('Escape');
  await expect(refused).toBeHidden();
  await expect(await typeDay(target, '2026-11-09')).toBeHidden();
  await expect(target).toContainText('9');
  await panel.getByRole('button', { name: 'Create ticket' }).click();
  await expect(recordTitle(panel, question)).toBeVisible();

  // The header counts the conversation's tickets and lists them; one opens in core's panel and
  // links back.
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(panel).toBeHidden();
  await header.getByRole('button', { name: 'Tickets: 1' }).click();
  await page.getByRole('link', { name: question, exact: true }).click();
  await expect(recordTitle(panel, question)).toBeVisible();
  await panel.getByRole('link', { name: 'Open in inbox', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`conversationId=${conversationId}`));
  await expect(page.getByRole('list', { name: 'Messages' })).toContainText(question);

  // The teammate reads the conversation but can't make a ticket from it.
  await teammate.page.goto(`${INBOX}?conversationId=${conversationId}`);
  await expect(teammate.page.getByRole('list', { name: 'Messages' })).toContainText(question);
  await expect(teammate.page.getByRole('button', { name: 'Create ticket' })).toBeHidden();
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

  await page.getByRole('link', { name: /Open in inbox/ }).click();
  await expect(page).toHaveURL(new RegExp(`conversationId=${conversationId}`));

  // A member without the inbox permission reads none of it.
  const outsider = await newMember(['frontline.channel.view']);

  await outsider.page.goto(path);
  await expect(
    outsider.page.getByText('You need the frontline.inbox.view permission').first(),
  ).toBeVisible();
  await expect(outsider.page.getByText(name)).toBeHidden();
});

import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { channelSections } from './channelSettings.ts';
import {
  addMessenger,
  createChannel,
  expect,
  expectAccessible,
  Id,
  INBOX,
  messengerApi,
  messengerIn,
  pick,
  pluginApi,
  recordPanel,
  test,
  unique,
  visitorOf,
} from './fixtures.ts';

/** The column of the open messenger page's sections. */
const sectionsOf = (page: Page) => page.getByRole('navigation', { name: 'Messenger' });

/** Opens section `name` of the open messenger page. */
const openSection = (page: Page, name: string) =>
  sectionsOf(page).getByRole('link', { name, exact: true }).click();

test('a messenger’s page opens on Install, with its code, secret and menu', async ({ page }) => {
  const channel = await createChannel(page);
  const panel = recordPanel(page);

  await page.goto(INBOX);

  const key = await addMessenger(page, channel);
  const messengerUrl = page.url();

  // The channel's settings list the messenger under Integrations, with a link to its page.
  await page.goto('/frontline/settings/channels');
  await page.getByRole('link', { name: channel, exact: true }).click();
  await channelSections(page).getByRole('link', { name: 'Integrations' }).click();
  await page.getByRole('link', { name: /^Settings of Website / }).click();
  await expect(page).toHaveURL(messengerUrl);

  // Archived from its panel, it takes no visitors until an admin unarchives it.
  await page.goto(`${INBOX}?panel=/detail/frontline:integration/${messengerUrl.split('/').pop()}`);
  await panel.getByRole('button', { name: 'Integration actions' }).click();
  await page.getByRole('option', { name: 'Archive' }).click();
  await expect(panel.getByText('Archived', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Integration actions' }).click();
  await page.getByRole('option', { name: 'Unarchive' }).click();
  await expect(panel.getByText('Active', { exact: true })).toBeVisible();

  // The panel leads to the messenger's page too, open on Install.
  await panel.getByRole('link', { name: 'Look, hours and install code' }).click();
  await expect(page).toHaveURL(messengerUrl);
  await expect(
    sectionsOf(page).getByRole('link', { name: 'Install', exact: true }),
  ).toHaveAttribute('aria-current', 'page');

  const install = page.getByText(`/widget/messenger.js?key=${key}"></script>`);

  await expect(install).toBeVisible();
  // Its copy button copies the code and leaves it in place.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await install.locator('..').getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByText('Copied', { exact: true })).toBeVisible();
  await expect(install).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`key=${key}`);

  // The secret the website signs visitors with: made, then rotated after a confirm.
  const secret = page.getByLabel('Messenger identity secret', { exact: true });

  await page.getByRole('button', { name: 'Make a secret' }).click();
  await expect(secret).toHaveText('••••••••');
  const copy = page.getByRole('button', { name: 'Copy Messenger identity secret' });
  await copy.click();
  const first = await page.evaluate(() => navigator.clipboard.readText());
  expect(first).toMatch(/^[\w-]{43}$/);

  await page.getByRole('button', { name: 'Rotate secret' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Rotate secret' }).click();
  await expect(async () => {
    await copy.click();
    const next = await page.evaluate(() => navigator.clipboard.readText());
    expect(next).toMatch(/^[\w-]{43}$/);
    expect(next).not.toBe(first);
  }).toPass({ timeout: 5000 });
  await expect(secret).toHaveText('••••••••');

  // The page's own menu archives it too, and the column's badge says so.
  await page.getByRole('button', { name: 'Messenger actions' }).click();
  await page.getByRole('option', { name: 'Archive' }).click();
  await expect(sectionsOf(page).getByText('Archived', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Messenger actions' }).click();
  await page.getByRole('option', { name: 'Unarchive' }).click();
  await expect(sectionsOf(page).getByText('Active', { exact: true })).toBeVisible();
});

test('an admin sets up the messenger across its sections and visitors get it', async ({
  page,
  api,
  plugin,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const channel = await rpc('channels/create', { name: `Site ${unique()}` }, Id);
  const title = `Hello from ${unique()}`;
  const preview = page.frameLocator('iframe[title="Messenger preview"]');

  const { id, publicKey: key } = await rpc(
    'integrations/create',
    { channelId: channel.id, kind: 'messenger', name: 'Website', config: { welcome: 'Hi' } },
    z.object({ id: z.string(), publicKey: z.string() }),
  );

  // The settings are one form across the sections. Each change shows in the preview, the real
  // widget in a frame, before it saves, and waits while the member opens another section.
  await page.goto(`${INBOX}/messengers/${id}/greeting`);
  await expect(page.getByRole('textbox', { name: 'Welcome message' })).toHaveValue('Hi');
  await page.getByRole('textbox', { name: 'Greeting title' }).fill(title);
  await expect(preview.getByRole('heading', { name: title })).toBeVisible();
  await openSection(page, 'Appearance');
  await page.getByRole('button', { name: 'Teal', exact: true }).click();
  await openSection(page, 'Availability');
  await pick(page, page.getByRole('combobox', { name: 'Set availability' }), 'By online hours');
  await page.getByRole('button', { name: 'Add hours' }).click();
  // Online hours show only once switched on.
  await expectAccessible(page, page.getByRole('button', { name: 'Add hours' }));
  await openSection(page, 'Behaviour');
  await page.getByRole('switch', { name: 'Ask for an email or phone' }).click();
  await page.getByRole('button', { name: 'Add page' }).click();
  await page.getByRole('textbox', { name: 'Button text' }).fill('Docs');
  await openSection(page, 'Bot');
  await page.getByRole('textbox', { name: 'Bot greeting' }).fill('I am the bot. Ask me anything.');
  await preview.getByRole('button', { name: 'Send us a message' }).click();
  await expect(preview.getByText('I am the bot. Ask me anything.')).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Back' })).toBeVisible();
  await openSection(page, 'Greeting');
  await expect(page.getByRole('textbox', { name: 'Greeting title' })).toHaveValue(title);

  // A website page with no address keeps Save from saving and opens the section to fix it.
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/messengers/${id}/behaviour$`));
  await expect(page.getByText('Enter the address, starting with https://')).toBeVisible();
  await page.getByRole('textbox', { name: 'Page address' }).click();
  await page.keyboard.type('https://example.com/docs');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Messenger saved')).toBeVisible();

  // Each section has its own address, which survives a reload.
  await page.goto(`${INBOX}/messengers/${id}/availability`);
  await expect(page.getByRole('combobox', { name: 'Set availability' })).toContainText(
    'By online hours',
  );

  const connected = await request.post(`${messengerApi(plugin)}/connect`, { data: { key } });

  expect(await connected.json()).toMatchObject({
    messenger: { greetingTitle: title, color: '#0F766E', requireAuth: true },
  });
});

test('a visitor who types a customer’s email reads as it, and a member merges them', async ({
  api,
  page,
  plugin,
  request,
  newMember,
}) => {
  // The teammate answers the inbox and sees customers, but may not merge them.
  const teammate = await newMember([
    'frontline.inbox.view',
    'frontline.inbox.view_all',
    'contacts.view',
  ]);

  const rpc = await pluginApi(api, request);
  const suffix = unique();
  const name = `Bold ${suffix}`;
  const email = `bold-${suffix}@e2e.test`;
  const channel = { name: `Site ${suffix}`, memberIds: [teammate.id] };
  const { id: channelId } = await rpc('channels/create', channel, Id);
  const key = await messengerIn(rpc, { requireAuth: true }, channelId);

  await api.customers.create({ firstName: 'Bold', lastName: suffix, primaryEmail: email });

  // Unsigned, the email stays off the visitor's lead, which reads as it.
  const visitor = await visitorOf(request, plugin, key, { email });
  const conversationId = await visitor.write(`Is my order ready ${suffix}`);
  const match = 'Another customer has this email';

  for (const member of [page, teammate.page]) {
    await member.goto(`${INBOX}?conversationId=${conversationId}`);

    const header = member.getByRole('region', { name: 'Conversation' }).locator('header');

    await expect(header.getByRole('button', { name: email })).toBeVisible();
    await header.getByRole('button', { name: 'Conversation details' }).click();
    await expect(recordPanel(member).getByText(match)).toBeVisible();
    await expect(recordPanel(member).getByText(name)).toBeVisible();
  }

  await expect(recordPanel(teammate.page).getByRole('button', { name: 'Merge' })).toBeHidden();

  // The owner merges the lead into the customer, and the conversation is theirs.
  await recordPanel(page).getByRole('button', { name: 'Merge' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Merge' }).click();

  const header = page.getByRole('region', { name: 'Conversation' }).locator('header');

  await expect(header.getByRole('button', { name })).toBeVisible();
  await expect(recordPanel(page).getByText(match)).toBeHidden();
  await expect(recordPanel(page).getByText('Typed email')).toBeHidden();
  expect(await visitor.write(`Thanks ${suffix}`, conversationId)).toBe(conversationId);
});

test('a website’s values that are no field show as tracked data beside the conversation', async ({
  page,
  plugin,
  request,
  api,
}) => {
  const rpc = await pluginApi(api, request);
  const suffix = unique();
  const key = await messengerIn(rpc, {});

  const visitor = await visitorOf(request, plugin, key, undefined, {
    'Plan name': `Gold ${suffix}`,
    'Last order': '2026-12-01',
  });

  const conversationId = await visitor.write(`Where is my parcel ${suffix}`);

  await page.goto(`${INBOX}?conversationId=${conversationId}`);
  await page
    .getByRole('region', { name: 'Conversation' })
    .locator('header')
    .getByRole('button', { name: 'Conversation details' })
    .click();

  const panel = recordPanel(page);

  await expect(panel.getByText('Tracked data')).toBeVisible();
  await expect(panel.getByText('Plan name')).toBeVisible();
  await expect(panel.getByText(`Gold ${suffix}`)).toBeVisible();
  await expect(panel.getByText('Dec 1, 2026')).toBeVisible();

  // The customer's own panel has them in its Tracked data tab.
  await panel.getByRole('button', { name: 'Visitor' }).click();
  await panel.getByRole('button', { name: /More/ }).click();
  await page.getByRole('menuitem', { name: 'Tracked data' }).click();
  await expect(panel.getByRole('tabpanel').getByText(`Gold ${suffix}`)).toBeVisible();
});

// A member outside the messenger's channel finds no such integration (inbox.spec.ts).
test('a channel member reads a messenger’s page but changes nothing', async ({
  page,
  newMember,
}) => {
  const teammate = await newMember(['frontline.channel.view']);
  const channel = await createChannel(page, teammate.fullName);

  await page.goto(INBOX);
  await addMessenger(page, channel);
  await teammate.page.goto(page.url());
  await expect(teammate.page.getByLabel('Messenger install code')).toContainText(
    '/widget/messenger.js?key=',
  );
  await expect(teammate.page.getByRole('button', { name: 'Make a secret' })).toBeHidden();
  await expect(teammate.page.getByRole('button', { name: 'Messenger actions' })).toBeHidden();
  await openSection(teammate.page, 'Greeting');
  await expect(teammate.page.getByRole('textbox', { name: 'Greeting title' })).toBeDisabled();
  await expect(teammate.page.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
});

test('a member without frontline permissions is refused a messenger’s page', async ({
  newMember,
}) => {
  const { page } = await newMember(['team.view']);

  // The API refuses before it looks the messenger up.
  await page.goto(`${INBOX}/messengers/${randomUUID()}/greeting`);
  await expect(page.getByText('You need the frontline.channel.view permission')).toBeVisible();
  await expect(sectionsOf(page)).toBeHidden();
});

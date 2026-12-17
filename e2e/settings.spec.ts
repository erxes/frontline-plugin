import type { Page } from '@playwright/test';
import { confirmDelete, expect, expectPage, test, unique } from './fixtures.ts';

const SETTINGS = '/frontline/settings';

/** Opens the page's Add sheet with `button`, fills its Name and creates the row. */
const addNamed = async (page: Page, button: string, name: string) => {
  await page.getByRole('button', { name: button }).first().click();
  const sheet = page.getByRole('dialog');

  await sheet.getByLabel('Name', { exact: true }).fill(name);

  await sheet.getByRole('button', { name: 'Create' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible();
};

test('the owner adds, finds and deletes tags', async ({ page }) => {
  const tag = `VIP ${unique()}`;

  await page.goto(`${SETTINGS}/tags`);
  await addNamed(page, 'Add tag', tag);
  // The filter bar's search lives in the address.
  await page.goto(`${SETTINGS}/tags?${new URLSearchParams({ searchValue: tag })}`);
  await expect(page.getByRole('row')).toHaveCount(2);

  // The whole colour cell opens the picker, not only its swatch.
  const colour = page.getByRole('button', { name: `Colour of ${tag}` });
  const cell = page.getByRole('cell').filter({ has: colour });
  const box = await cell.boundingBox();

  await cell.click({ position: { x: (box?.width ?? 0) * 0.85, y: (box?.height ?? 0) / 2 } });
  await expect(colour).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: `Actions for ${tag}` }).click();
  await page.getByRole('option', { name: 'Delete' }).click();
  await confirmDelete(page);
  await expect(page.getByRole('row', { name: new RegExp(tag) })).toBeHidden();
});

test('core’s Settings open Frontline’s at its channels, where an admin adds integrations', async ({
  page,
}) => {
  await page.goto('/settings');
  await page.getByRole('link', { name: 'Frontline', exact: true }).click();
  await expect(page).toHaveURL(`${SETTINGS}/channels`);
  await expect(page.getByRole('button', { name: 'Create channel' }).first()).toBeVisible();
});

test('the sidebar opens every Frontline page, and Settings opens its own sidebar', async ({
  page,
}) => {
  // Each link, its page and the page's heading, and the group it folds under. Tickets is headed by
  // its first pipeline.
  const pages: [string, string, string?, string?][] = [
    ['Inbox', '/frontline/inbox', 'Inbox'],
    ['Tickets', '/frontline/tickets'],
    ['Forms', '/frontline/forms', 'Forms'],
    ['Surveys', '/frontline/surveys', 'Surveys'],
    ['Knowledge base', '/frontline/knowledgebase', 'Knowledge base'],
    ['Help centers', '/frontline/help-centers', 'Help centers'],
    ['Overview', '/frontline/reports', 'Overview', 'Reports'],
    ['History', '/frontline/calls/history', 'Call history', 'Calls'],
    ['Queues', '/frontline/calls/queues', 'Queues'],
  ];

  const settings = {
    Tags: `${SETTINGS}/tags`,
    Channels: `${SETTINGS}/channels`,
  };

  await page.goto('/frontline/tickets');

  for (const [name, path, heading, group] of pages) {
    // A folded group opens before its link shows; it stays open on its own pages.

    if (group) await page.getByRole('button', { name: group, exact: true }).click();

    // A link with counts says how many: "Inbox 12 unread", "History 14 calls".
    await page.getByRole('link', { name: new RegExp(`^${name}( \\d+ (unread|calls?))?$`) }).click();
    await expect(page).toHaveURL(new RegExp(`${path}(/|\\?|$)`));

    if (heading) await expectPage(page, heading);
  }

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(`${SETTINGS}/channels`);

  for (const [name, path] of Object.entries(settings)) {
    await page.getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(path);
    await expectPage(page, name);
  }

  await page.getByRole('link', { name: 'Exit settings' }).click();
  await expect(page).toHaveURL(/\/frontline\/inbox/);
});

test('old settings links lead to the current Frontline and core pages', async ({ page }) => {
  // Branches, departments and ticket properties are core's, edited in its own settings. An old
  // link stays in frontline's settings, so the app's tab never keeps a page that leaves the app.
  await page.goto(`${SETTINGS}/departments`);
  await expect(page).toHaveURL(`${SETTINGS}/channels`);
  await page.getByRole('link', { name: 'Structure', exact: true }).click();
  await expect(page).toHaveURL('/settings/structure');

  await page.goto(`${SETTINGS}/ticket-properties`);
  await expect(page).toHaveURL(`${SETTINGS}/channels`);
  await page.getByRole('link', { name: 'Ticket fields', exact: true }).click();
  await expect(page).toHaveURL('/settings/data-model/fields/frontline.ticket');

  // A record's address without its id opens the channels, not a blank page.
  await page.goto(`${SETTINGS}/response-templates`);
  await expect(page).toHaveURL(`${SETTINGS}/channels`);
  await expect(page.getByRole('button', { name: 'Create channel' }).first()).toBeVisible();

  // The knowledge base under its spelled-out name opens it, and an unknown page the inbox.
  await page.goto('/frontline/knowledge-base');
  await expect(page).toHaveURL(/\/frontline\/knowledgebase/);
  await page.goto('/frontline/nowhere');
  await expect(page).toHaveURL(/\/frontline\/inbox/);
});

test('old channel links open their current records', async ({ page }) => {
  // The old channel pages' links open their record's new place.
  const old = {
    'channels/c-1/pipelines/p-1/statuses': `${SETTINGS}/pipelines/p-1`,
    'channels/c-1/forms/create': '/frontline/forms',
    'channels/c-1/surveys/s-1': '/frontline/surveys/s-1',
    // Accounts live in core's Integrations now; frontline's old pages for them open the channels.
    'config/meta': `${SETTINGS}/channels`,
    accounts: `${SETTINGS}/channels`,
  };

  for (const [from, to] of Object.entries(old)) {
    await page.goto(`${SETTINGS}/${from}`);
    await expect(page).toHaveURL(to);
  }
});

test('a channel member reads the settings, and a member without frontline permissions is refused', async ({
  page,
  newMember,
}) => {
  const tag = `Billing ${unique()}`;
  const reader = await newMember(['frontline.channel.view']);
  const stranger = await newMember(['team.view']);

  await page.goto(`${SETTINGS}/tags`);
  await addNamed(page, 'Add tag', tag);

  await reader.page.goto(`${SETTINGS}/tags`);
  await expect(reader.page.getByRole('row', { name: new RegExp(tag) })).toBeVisible();
  await expect(reader.page.getByRole('button', { name: 'Add tag' })).toBeHidden();
  await expect(reader.page.getByRole('button', { name: `Actions for ${tag}` })).toBeHidden();

  await stranger.page.goto(`${SETTINGS}/tags`);
  await expect(
    // Tags label conversations and so calls too, so the inbox's and calls' readers read them.
    stranger.page.getByText(
      'You need the frontline.channel.view or frontline.inbox.view or frontline.call.view permission',
    ),
  ).toBeVisible();
});

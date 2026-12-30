import type { Page } from '@playwright/test';
import {
  addMessenger,
  confirmDelete,
  expect,
  expectAccessible,
  filterBy,
  Id,
  INBOX,
  openMessenger,
  pick,
  pluginApi,
  recordPanel,
  recordTitle,
  showEmpty,
  test,
  unique,
} from './fixtures.ts';
import { createPipeline, openChannelPipelines, openPipeline } from './pipelines.ts';

const TICKETS = '/frontline/tickets';

/** A one-pixel PNG. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

// One after the other: every test files tickets in the owner's organisation.
test.describe.configure({ mode: 'default' });

/** A ticket's name in the list, a link to it; its number comes first. */
const ticket = (page: Page, name: string) =>
  page.getByRole('link', { name: new RegExp(`^\\S*\\s?${name}$`) });

/** Picks the list's display in its Display menu. */
const display = async (page: Page, name: 'List' | 'Board' | 'Table') => {
  await page.getByRole('button', { name: 'Display' }).click();
  await page.getByRole('button', { name, exact: true }).click();
  await page.keyboard.press('Escape');
};

test('a member files, changes and filters tickets in the list', async ({ page, api, request }) => {
  // The channel and pipelines come from the API: pipelines.spec drives their screens.
  const rpc = await pluginApi(api, request);
  const channel = `Support ${unique()}`;
  const { id: channelId } = await rpc('channels/create', { name: channel }, Id);
  const pipeline = `Returns ${unique()}`;

  // The sidebar lists pipelines once there are two, and a shard starts on a fresh database.
  for (const name of [`Returns ${unique()}`, pipeline])
    await rpc('pipelines/create', { channelId, name }, Id);
  const panel = recordPanel(page);
  const refund = `Refund ${unique()}`;
  const login = `Login ${unique()}`;

  // Create ticket drafts one in core's side panel; it then opens there, edited in place.
  await openPipeline(page, pipeline);
  const ofPipeline = page.url();

  await page.getByRole('button', { name: 'Create ticket' }).first().click();
  await pick(page, panel.getByRole('combobox', { name: 'Pipeline' }), `${channel} › ${pipeline}`);
  await panel.getByLabel('Name').fill(refund);

  // The panel and its draft outlive a reload until the ticket is created.
  await page.reload();
  await expect(panel.getByRole('textbox', { name: 'Name' })).toHaveValue(refund);
  await expect(panel.getByRole('combobox', { name: 'Pipeline' })).toContainText(pipeline);
  await panel.getByRole('button', { name: 'Create ticket' }).click();
  await expect(recordTitle(panel, refund)).toBeVisible();
  await pick(page, panel.getByRole('combobox', { name: 'Priority' }), 'High');
  await expect(page.getByRole('button', { name: `Priority of ${refund}: High` })).toBeVisible();
  await expect(panel.getByText('Status changed')).toBeVisible();

  // An attached image shows as its thumbnail, which opens the file.
  await panel.locator('input[aria-label="Attach a file"]').setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG, 'base64'),
  });
  const thumbnail = panel.getByRole('link', { name: 'receipt.png' }).getByRole('img');

  await expect.poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);

  // Core's Activity tab lists each change, from the events the change published.
  await panel.getByRole('tab', { name: 'Activity' }).click();
  await expect(panel.getByText('Changed priority')).toBeVisible();
  await expect(panel.getByText(`Created ${refund} in New`)).toBeVisible();

  // A status's "+" drafts a ticket in it.
  await page.goto(ofPipeline);
  await page.getByRole('button', { name: 'Add a ticket to New' }).click();
  await panel.getByLabel('Name').fill(login);
  await panel.getByRole('button', { name: 'Create ticket' }).click();
  await expect(page.getByRole('region', { name: 'New' })).toContainText(login);
  // Core's panel shows the sent draft until the new ticket opens; a draft started before that is
  // swapped out under the pointer.
  await expect(recordTitle(panel, login)).toBeVisible();

  // Cancel asks before it throws a draft away.
  const draftName = panel.getByRole('textbox', { name: 'Name' });
  await page.getByRole('button', { name: 'Add a ticket to New' }).click();
  await draftName.fill('Dropped');
  await expect(draftName).toHaveValue('Dropped');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
  await page.getByRole('button', { name: 'Add a ticket to New' }).click();
  await expect(draftName).toHaveValue('');
  await panel.getByRole('button', { name: 'Cancel' }).click();

  // The filter lives in the address, so a reload keeps it.
  await page.goto(ofPipeline);
  await filterBy(page, 'Priority', 'High');
  await expect(page).toHaveURL(/subject\.priority/);
  await page.reload();
  await expect(ticket(page, refund)).toBeVisible();
  await expect(ticket(page, login)).toBeHidden();
  await page.goto(ofPipeline);
  await expect(ticket(page, login)).toBeVisible();
});

test('a draft opened from another pipeline asks before it drops what the member wrote', async ({
  page,
}) => {
  const channel = await openChannelPipelines(page);
  const first = await createPipeline(page);
  const second = await createPipeline(page);
  const panel = recordPanel(page);
  const draftName = panel.getByRole('textbox', { name: 'Name' });
  const filing = panel.getByRole('combobox', { name: 'Pipeline' });
  const drop = page.getByRole('alertdialog');

  await openPipeline(page, first);
  await page.getByRole('button', { name: 'Create ticket' }).first().click();
  await draftName.fill('Kept');

  // Keeping it shows the draft where it was.
  await openPipeline(page, second);
  await page.getByRole('button', { name: 'Create ticket' }).first().click();
  await expect(drop).toContainText('Drop the new ticket you started elsewhere?');
  await drop.getByRole('button', { name: 'Cancel' }).click();
  await expect(draftName).toHaveValue('Kept');
  await expect(filing).toHaveText(`${channel} › ${first}`);

  // Discarding starts a draft in the pipeline it was opened from.
  await openPipeline(page, second);
  await page.getByRole('button', { name: 'Create ticket' }).first().click();
  await drop.getByRole('button', { name: 'Discard' }).click();
  await expect(draftName).toHaveValue('');
  await expect(filing).toHaveText(`${channel} › ${second}`);

  // A manual choice sticks even before the member types a name.
  await pick(page, filing, `${channel} › ${first}`);
  await draftName.fill('Refiled');
  await expect(filing).toHaveText(`${channel} › ${first}`);
});

test('a member changes tickets in one go, sees them on the board and deletes them in the table', async ({
  page,
  newMember,
}) => {
  const teammate = await newMember(['frontline.channel.view']);
  const channel = await openChannelPipelines(page, teammate.fullName);
  const pipeline = await createPipeline(page);
  const panel = recordPanel(page);
  const refund = `Refund ${unique()}`;
  const names = [refund, `Login ${unique()}`];

  await openPipeline(page, pipeline);
  const ofPipeline = page.url();

  // C opens the create panel, as the button does, once the button shows.
  await expect(page.getByRole('button', { name: 'Create ticket' }).first()).toBeVisible();

  for (const name of names) {
    await (name === refund
      ? page.keyboard.press('c')
      : page.getByRole('button', { name: 'Create ticket' }).first().click());
    await pick(page, panel.getByRole('combobox', { name: 'Pipeline' }), `${channel} › ${pipeline}`);
    await panel.getByLabel('Name').fill(name);
    await panel.getByRole('button', { name: 'Create ticket' }).click();
    await expect(recordTitle(panel, name)).toBeVisible();
  }

  // A member of the channel changes tickets but can't delete them. Its one pipeline shows first.
  await teammate.page.goto(TICKETS);
  await teammate.page.getByRole('button', { name: `Actions for ${refund}` }).click();
  await expect(teammate.page.getByRole('option', { name: 'Archive' })).toBeVisible();
  await expect(teammate.page.getByRole('option', { name: 'Delete' })).toBeHidden();

  // They follow it from the menu, which then offers to unfollow.
  await teammate.page.getByRole('option', { name: 'Follow' }).click();
  await teammate.page.getByRole('button', { name: `Actions for ${refund}` }).click();
  await expect(teammate.page.getByRole('option', { name: 'Unfollow' })).toBeVisible();
  await teammate.page.keyboard.press('Escape');

  await page.goto(ofPipeline);

  // A status's checkbox picks its tickets, and the bar changes them in one go.
  await page.getByRole('checkbox', { name: 'Select all in New' }).click();
  await pick(page, page.getByRole('button', { name: 'Priority', exact: true }), 'Medium');

  for (const name of names) {
    await expect(page.getByRole('button', { name: `Priority of ${name}: Medium` })).toBeVisible();
  }

  // The board lays the pipeline's statuses out as columns, each counting its own; Space picks a
  // card up and the arrow keys carry it to the next column, each step said aloud.
  await display(page, 'Board');
  await expect(page.getByRole('region', { name: 'New' })).toContainText(refund);
  await page
    .getByRole('region', { name: 'New' })
    .locator('[aria-roledescription="movable card"]', { hasText: refund })
    .focus();
  await page.keyboard.press('Space');
  await expect(page.getByText(`${refund} is in New.`)).toBeAttached();
  // dnd-kit listens for the arrow keys from the next timer tick after the pick-up.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)));
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText(`${refund} is in Open.`)).toBeAttached();
  await page.keyboard.press('Space');
  await expect(page.getByRole('region', { name: 'Open' })).toContainText(refund);
  await expect(page.getByRole('region', { name: 'New' })).not.toContainText(refund);

  // The table's bar deletes both.
  await display(page, 'Table');
  await page.getByRole('checkbox', { name: 'Select all rows' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Delete 2 tickets?');
  await confirmDelete(page);
  await expect(page.getByText('2 tickets deleted')).toBeVisible();
  await expect(page.getByText(`No tickets in ${pipeline} yet`)).toBeVisible();
  await display(page, 'List');
});

test('a member filters tickets by tag, department and property', async ({ page, api }) => {
  const tag = `Urgent ${unique()}`;
  const department = `Care ${unique()}`;
  const property = `Plan ${unique()}`;
  const name = `Invoice ${unique()}`;
  const other = `Refund ${unique()}`;
  const panel = recordPanel(page);

  const rpc = await pluginApi(api, page.request);
  await rpc('tags/create', { type: 'ticket', name: tag }, Id);
  // Departments are core's; frontline copies the new one when core tells it.
  await api.units.create({ kind: 'department', name: department });
  // Ticket fields are core's Data Extensions fields on `frontline.ticket`.
  const code = `plan${unique()}`;

  const field = { recordType: 'frontline.ticket', label: property };
  const group = await api.dataFieldGroups.create({ ...field, code });

  await api.dataFields.create({
    ...field,
    key: code,
    groupId: group.id,
    type: 'select',
    options: ['Gold', 'Silver'].map((label) => ({ value: label.toLowerCase(), label })),
  });

  const channel = `Support ${unique()}`;
  const pipeline = `Returns ${unique()}`;
  const { id: channelId } = await rpc('channels/create', { name: channel }, Id);
  const { id } = await rpc('pipelines/create', { channelId, name: pipeline }, Id);
  await rpc('tickets/create', { pipelineId: id, name: other }, Id);
  await page.goto(`${TICKETS}?pipeline=${id}`);

  await page.getByRole('button', { name: 'Create ticket' }).first().click();
  await pick(page, panel.getByRole('combobox', { name: 'Pipeline' }), `${channel} › ${pipeline}`);
  await panel.getByLabel('Name').fill(name);
  const plan = panel.getByLabel(property, { exact: true });

  // Its group waits folded, with how many fields it holds.
  await expect(plan).toBeHidden();
  await panel.getByRole('button', { name: `${property} · 1` }).click();
  await plan.click();
  const search = page.getByPlaceholder(property);
  await search.fill('Silver');
  await expect(page.getByRole('option', { name: 'Silver', exact: true })).toBeVisible();
  await search.press('Enter');
  await expect(search).toBeHidden();
  await expect(plan).toContainText('Silver');
  await pick(page, plan, 'Gold');
  await panel.getByRole('button', { name: 'Create ticket' }).click();
  await expect(recordTitle(panel, name)).toBeVisible();

  await expect(panel.getByText(`${property}: Gold`)).toBeVisible();
  await panel.getByRole('button', { name: 'Tags' }).click();
  await page.getByRole('option', { name: tag }).click();
  await expect(page.getByRole('option', { name: tag })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel.getByRole('button', { name: 'Tags' })).toContainText(tag);
  await showEmpty(panel, 'Labels');
  await panel.getByRole('button', { name: 'Department' }).click();
  await page.getByRole('option', { name: department }).click();
  await page.keyboard.press('Escape');
  await expect(panel.getByRole('button', { name: 'Department' })).toContainText(department);
  // The panel with tags and a department filled in.
  await expectAccessible(page, panel.getByText('Contacts'));

  // The filter bar narrows the list by the ticket's tag; its card shows the tag and the value.
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(ticket(page, other)).toBeVisible();
  await filterBy(page, 'Tags', tag);
  await expect(ticket(page, other)).toBeHidden();
  await expect(ticket(page, name)).toBeVisible();
  await display(page, 'Board');
  await expect(page.getByText(`${property}: Gold`)).toBeVisible();
  await display(page, 'List');
  await page.getByRole('button', { name: 'Remove Tags filter' }).click();
  await expect(ticket(page, other)).toBeVisible();
  await filterBy(page, 'Department', department);
  await expect(ticket(page, other)).toBeHidden();
  await expect(ticket(page, name)).toBeVisible();
  await page.getByRole('button', { name: 'Remove Department filter' }).click();
  await filterBy(page, property, 'Silver');
  await expect(ticket(page, name)).toBeHidden();
  await page.getByRole('button', { name: `Remove ${property} filter` }).click();
  await filterBy(page, property, 'Gold');
  await expect(ticket(page, name)).toBeVisible();
});

test('a visitor files a ticket from the widget in a pipeline the messenger offers', async ({
  page,
  plugin,
}) => {
  const channel = await openChannelPipelines(page);
  const pipeline = await createPipeline(page);
  const subject = `Broken zip ${unique()}`;

  await page.goto(INBOX);

  const key = await addMessenger(page, channel);

  await page
    .getByRole('navigation', { name: 'Messenger' })
    .getByRole('link', { name: 'Tickets', exact: true })
    .click();
  await page.getByRole('checkbox', { name: pipeline }).click();

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Messenger saved')).toBeVisible();

  await using site = await openMessenger(page.context(), plugin, key);
  const { shop, panel } = site;

  await panel.getByRole('button', { name: /^Tickets/ }).click();
  await expect(panel).toContainText('You have no tickets yet.');

  // The team answers by email or phone, so the visitor leaves one before the form.
  await panel.getByRole('button', { name: 'File a ticket' }).click();
  await panel.getByRole('textbox', { name: 'Email or phone' }).fill(`${unique()}@example.com`);
  await panel.getByRole('button', { name: 'Continue' }).click();
  await panel.getByRole('textbox', { name: 'Subject' }).fill(subject);
  await panel.getByRole('textbox', { name: 'What happened' }).fill('The zip came off on day one.');
  // The widget's ticket form and list show only for a messenger that offers a pipeline.
  await expectAccessible(shop, panel.getByRole('textbox', { name: 'What happened' }));
  await panel.getByRole('button', { name: 'Send ticket' }).click();
  await expect(panel.getByRole('list', { name: 'Your tickets' })).toContainText(subject);
  await expectAccessible(shop, panel.getByRole('list', { name: 'Your tickets' }));

  await openPipeline(page, pipeline);
  await ticket(page, subject).click();

  // A comment on the ticket's Comments tab reaches the visitor's open ticket tab.
  const record = recordPanel(page);
  const reply = `A new zip is on its way ${unique()}`;

  await record.getByRole('tab', { name: 'Comments' }).click();
  await record.getByRole('textbox', { name: 'Comment' }).fill(reply);
  await record.getByRole('button', { name: 'Send to customer' }).click();
  await expect(record.getByRole('listitem').filter({ hasText: reply })).toBeVisible();

  await panel.getByText(subject).click();
  await expect(panel.getByRole('list', { name: 'Comments' })).toContainText(reply);
});

test('a member without frontline permissions is refused the tickets', async ({ newMember }) => {
  const { page } = await newMember(['team.view']);

  await page.goto(TICKETS);
  await expect(page.getByText('You need the frontline.channel.view permission')).toBeVisible();
});

import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { z } from 'zod';
import {
  confirmDelete,
  type coreClient,
  expect,
  Id,
  moveByKeys,
  pick,
  pluginApi,
  recordPanel,
  recordPath,
  recordTitle,
  test,
  unique,
} from './fixtures.ts';
import { createPipeline, openChannelPipelines } from './pipelines.ts';

/**
 * Opens the in-place editor of a field in `area`, types `value` and saves it with Enter. The
 * editor is the open popover's one box: core's number editor has no name of its own
 * (erxes/erxes#10607).
 */
const editIn = async (area: Locator, field: RegExp, value: string) => {
  await area.getByRole('button', { name: field }).click();

  const editor = area.page().getByRole('dialog').getByRole('textbox');

  await editor.fill(value);
  await editor.press('Enter');
  await expect(editor).toBeHidden();
};

/** The same for a field of the open record. */
const editField = (page: Page, field: RegExp, value: string) =>
  editIn(recordPanel(page), field, value);

/** The photo as a ticket keeps it: in core's storage, which gives it to members only. */
const stored = async (
  photo: Buffer,
  api: ReturnType<typeof coreClient>,
  request: APIRequestContext,
) => {
  const taken = { name: 'lamp.png', contentType: 'image/png', size: photo.length };
  const { file, upload } = await api.files.createUpload(taken);
  const { method, headers } = upload;

  await request.fetch(upload.url, { method, headers, data: photo });

  const { url, name } = await api.files.complete({ id: file.id });

  return { url, name };
};

/** The photos of a pipeline's public tickets. */
const PublicPhotos = z.object({
  tickets: z.array(z.object({ attachments: z.array(z.object({ url: z.string() })) })),
});

test('a channel admin creates a pipeline and sets its ticket numbers; a member reads them', async ({
  page,
  newMember,
}) => {
  const teammate = await newMember(['frontline.channel.view']);
  const panel = recordPanel(page);

  await openChannelPipelines(page, teammate.fullName);

  await page.getByRole('button', { name: 'Create pipeline' }).first().click();
  await panel.getByLabel('Name').fill('Returns');
  await panel.getByLabel('Description').fill('Refunds and exchanges');

  await panel.getByRole('button', { name: 'Create pipeline' }).click();
  await expect(recordTitle(panel, 'Returns')).toBeVisible();
  await expect(page.getByRole('row', { name: /Returns/ })).toBeVisible();

  // The ticket number is edited in place, and the preview shows what a ticket made today gets.
  await editField(page, /^Ticket number/, 'RT-{year}-');
  await editField(page, /^Digits/, '4');
  await expect(panel.locator('output')).toContainText(`RT-${new Date().getFullYear()}-0000`);

  await page.reload();
  await expect(panel.getByRole('button', { name: /^Ticket number RT-\{year\}-/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Digits 4/ })).toBeVisible();

  // A member of the channel reads its pipelines and can't change them.
  await teammate.page.goto(page.url().split('?')[0] ?? '');
  await expect(teammate.page.getByRole('link', { name: 'Returns' })).toBeVisible();
  await expect(teammate.page.getByRole('button', { name: 'Create pipeline' })).toBeHidden();
  await expect(teammate.page.getByRole('button', { name: 'Actions for Returns' })).toBeHidden();

  await teammate.page.getByRole('link', { name: 'Returns' }).click();
  await expect(
    recordPanel(teammate.page).getByRole('button', { name: /^Ticket number/ }),
  ).toBeDisabled();
});

test("a channel admin adds, reorders, edits and deletes a pipeline's statuses", async ({
  page,
  newMember,
}) => {
  const teammate = await newMember(['frontline.channel.view']);
  const panel = recordPanel(page);

  await openChannelPipelines(page, teammate.fullName);
  await createPipeline(page);
  await panel.getByRole('tab', { name: 'Ticket statuses' }).click();
  const open = panel.getByRole('region', { name: 'Open' });

  // A new pipeline starts with a status in each stage.
  for (const stage of ['New', 'Open', 'In progress', 'Resolved', 'Closed', 'Cancelled']) {
    await expect(
      panel.getByRole('region', { name: stage }).getByRole('button', { name: stage, exact: true }),
    ).toBeVisible();
  }

  await panel.getByRole('button', { name: 'Add a status to Open' }).click();
  await page.getByLabel('Status name').fill('Waiting on customer');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(open.getByRole('listitem').last()).toContainText('Waiting on customer');

  // The keyboard moves a status up its stage, and the order is saved.
  const handle = open.getByRole('button', { name: 'Reorder Waiting on customer' });

  await moveByKeys(handle, 'ArrowUp', 'Waiting on customer', 'Open');
  await expect(open.getByRole('listitem').first()).toContainText('Waiting on customer');
  await page.reload();
  await panel.getByRole('tab', { name: 'Ticket statuses' }).click();
  await expect(open.getByRole('listitem').first()).toContainText('Waiting on customer');

  // The name is edited in place.
  await open.getByRole('button', { name: 'Waiting on customer', exact: true }).click();
  await page.getByPlaceholder('Name').fill('Waiting');
  await page.keyboard.press('Enter');
  await expect(open.getByRole('button', { name: 'Waiting', exact: true })).toBeVisible();

  await teammate.page.goto(page.url());
  const theirPanel = recordPanel(teammate.page);

  await theirPanel.getByRole('tab', { name: 'Ticket statuses' }).click();
  await expect(theirPanel.getByRole('button', { name: 'Waiting', exact: true })).toBeDisabled();
  await expect(theirPanel.getByRole('button', { name: 'Add a status to Open' })).toBeHidden();
  await expect(theirPanel.getByRole('button', { name: 'Reorder Waiting' })).toBeHidden();

  await open.getByRole('button', { name: 'Actions for Waiting' }).click();
  await page.getByRole('option', { name: 'Delete' }).click();
  await confirmDelete(page);
  await expect(open.getByRole('listitem')).toHaveCount(1);

  // A stage's checkbox picks its statuses, and the bar under the list deletes them at once.
  const cancelled = panel.getByRole('region', { name: 'Cancelled' });

  await panel.getByRole('checkbox', { name: 'Select all in Cancelled' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await confirmDelete(page);
  await expect(cancelled.getByRole('listitem')).toHaveCount(0);
});

test("a channel admin sets a pipeline's SLA", async ({ page }) => {
  const panel = recordPanel(page);

  await openChannelPipelines(page);
  await createPipeline(page);
  await panel.getByRole('tab', { name: 'SLA' }).click();
  await panel.getByRole('switch', { name: 'Keep an SLA' }).click();

  // Each priority is a section with its two times.
  const critical = panel
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Critical', exact: true }) });

  await editIn(critical, /^First response/, '1');
  await editIn(critical, /^Resolution/, '4');
  await editField(page, /^Warn before/, '0.5');

  await page.reload();
  await panel.getByRole('tab', { name: 'SLA' }).click();
  await expect(panel.getByRole('switch', { name: 'Keep an SLA' })).toBeChecked();
  await expect(critical.getByRole('button', { name: /^First response 1 h/ })).toBeVisible();
  await expect(critical.getByRole('button', { name: /^Resolution 4 h/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Warn before 0\.5 h/ })).toBeVisible();
});

test('a channel admin sets who sees a pipeline and its tickets and who moves them, which a member only reads', async ({
  page,
  newMember,
}) => {
  const teammate = await newMember(['frontline.channel.view']);
  const panel = recordPanel(page);

  await openChannelPipelines(page, teammate.fullName);
  const pipeline = await createPipeline(page);
  const pipelinePanel = page.url();

  await panel.getByRole('tab', { name: 'Permissions' }).click();

  const checkUser = panel.getByRole('switch', {
    name: 'Members see only tickets they created, hold or follow',
  });

  await checkUser.click();
  await expect(checkUser).toBeChecked();
  await panel.getByRole('switch', { name: 'New is private' }).click();
  await expect(panel.getByText('Who sees it')).toBeVisible();

  await page.reload();
  await panel.getByRole('tab', { name: 'Permissions' }).click();
  await expect(checkUser).toBeChecked();
  await expect(panel.getByRole('switch', { name: 'New is private' })).toBeChecked();

  const theirPanel = recordPanel(teammate.page);

  await teammate.page.goto(pipelinePanel);
  await theirPanel.getByRole('tab', { name: 'Permissions' }).click();
  await expect(
    theirPanel.getByRole('switch', {
      name: 'Members see only tickets they created, hold or follow',
    }),
  ).toBeDisabled();

  // Made private without them, the pipeline is gone for the member.
  const isPrivate = panel.getByRole('switch', { name: `${pipeline} is private` });

  await isPrivate.click();
  await expect(isPrivate).toBeChecked();
  await teammate.page.reload();
  await expect(theirPanel.getByRole('heading', { name: 'No such pipeline' })).toBeVisible();
});

test("a channel admin shows a pipeline's tickets to everyone, which a member only reads", async ({
  page,
  api,
  request,
  newMember,
}) => {
  const teammate = await newMember(['frontline.channel.view']);
  const rpc = await pluginApi(api, request);
  const channel = { name: `City ${unique()}`, memberIds: [teammate.id] };
  const { id: channelId } = await rpc('channels/create', channel, Id);
  const name = `Requests ${unique()}`;
  const { id } = await rpc('pipelines/create', { channelId, name }, Id);
  const list = `/frontline/settings/channels/${channelId}/pipelines/all`;
  const panel = recordPanel(page);
  const isPublic = panel.getByRole('switch', { name: `Show tickets of ${name} publicly` });
  const isPrivate = panel.getByRole('switch', { name: `${name} is private` });
  const address = panel.getByText(/\/api\/public\//);
  const label = `Street ${unique()}`;

  // A group of this pipeline's alone, so no other spec's ticket shows its field.
  const group = await api.dataFieldGroups.create({
    recordType: 'frontline.ticket',
    label,
    code: `street${unique()}`,
    appliesTo: { pipeline: [id] },
  });

  const street = await api.dataFields.create({
    recordType: 'frontline.ticket',
    groupId: group.id,
    key: `street${unique()}`,
    label,
    type: 'text',
  });

  const photo = await page.screenshot();

  const light = {
    pipelineId: id,
    name: 'Broken street light',
    description: 'The lamp by the gate is out',
    attachments: [await stored(photo, api, request)],
    propertiesData: { [street.id]: 'Peace Avenue' },
  };

  const isShown = panel.getByRole('switch', { name: `Show ${label} publicly` });

  await rpc('tickets/create', light, Id);
  await page.goto(recordPath(list, 'frontline:pipeline', id));
  await panel.getByRole('tab', { name: 'Permissions' }).click();

  // It asks first, and stays off when refused.
  await isPublic.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(isPublic).not.toBeChecked();
  await isPublic.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Show publicly' }).click();
  await expect(isPublic).toBeChecked();

  // Anyone reads the tickets at its address, without signing in.
  const url = (await address.textContent()) ?? '';
  const shown = await fetch(url);
  const text = await shown.text();

  expect(shown.status).toBe(200);
  expect(text).toContain('Broken street light');
  expect(text).toContain('The lamp by the gate is out');
  expect(text).not.toContain('Peace Avenue');

  const [seen] = PublicPhotos.parse(JSON.parse(text)).tickets;
  const opened = await fetch(seen?.attachments[0]?.url ?? '');

  expect(opened.headers.get('content-type')).toBe('image/png');
  expect(Buffer.from(await opened.arrayBuffer()).equals(photo)).toBe(true);

  // A field shows once the admin picks it.
  await isShown.click();
  await expect(isShown).toBeChecked();
  await expect.poll(async () => (await fetch(url)).text()).toContain('Peace Avenue');
  await page.reload();
  await panel.getByRole('tab', { name: 'Permissions' }).click();
  await expect(isShown).toBeChecked();

  const theirPanel = recordPanel(teammate.page);

  await teammate.page.goto(recordPath(list, 'frontline:pipeline', id));
  await theirPanel.getByRole('tab', { name: 'Permissions' }).click();
  await expect(theirPanel.getByRole('switch', { name: /^Show tickets of/ })).toBeDisabled();
  await expect(theirPanel.getByRole('switch', { name: `Show ${label} publicly` })).toBeDisabled();

  // A private pipeline shows to nobody outside, and doesn't again when it opens.
  await isPrivate.click();
  await expect(isPublic).toBeDisabled();
  await expect(address).toBeHidden();
  await expect(isShown).toBeHidden();
  await isPrivate.click();
  await expect(isPublic).toBeEnabled();
  await expect(isPublic).not.toBeChecked();
  expect((await fetch(url)).status).toBe(404);
});

test('a channel admin moves a pipeline to another channel and deletes it there', async ({
  page,
}) => {
  const other = await openChannelPipelines(page);
  const pipelinesOfOther = page.url();

  await openChannelPipelines(page);
  const pipelines = page.url();
  const pipeline = await createPipeline(page);

  await page.goto(pipelines);
  await page.getByRole('button', { name: `Actions for ${pipeline}` }).click();
  await page.getByRole('option', { name: 'Move to channel' }).click();

  // The pipeline opens with the question at its top.
  const move = recordPanel(page).getByRole('form', { name: 'Move to channel' });

  await pick(page, move.getByRole('combobox', { name: 'Channel' }), other);
  await move.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByText(`Moved to ${other}`)).toBeVisible();
  await expect(page.getByText('No pipelines yet')).toBeVisible();

  await page.goto(pipelinesOfOther);
  await page
    .getByRole('row', { name: new RegExp(pipeline) })
    .getByRole('checkbox')
    .click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await confirmDelete(page);
  await expect(page.getByText('Pipeline deleted')).toBeVisible();
  await expect(page.getByText('No pipelines yet')).toBeVisible();
});

test('a member without frontline permissions is refused the pipelines', async ({ newMember }) => {
  const { page } = await newMember(['team.view']);

  await page.goto('/frontline/settings/channels/missing/pipelines/all');
  await expect(page.getByText('You need the frontline.channel.view permission')).toBeVisible();
});

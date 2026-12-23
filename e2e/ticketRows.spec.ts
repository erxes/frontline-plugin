import { z } from 'zod';
import { expect, Id, pick, pluginApi, test, unique } from './fixtures.ts';

/** A pipeline's statuses, by name. */
const Choices = z.object({
  statuses: z.array(z.object({ id: z.string(), pipelineId: z.string(), name: z.string() })),
});

test('a list row changes its ticket in place, as a task row of Operation', async ({
  page,
  api,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const { id: channelId } = await rpc('channels/create', { name: `Support ${unique()}` }, Id);
  const pipeline = { channelId, name: `Returns ${unique()}` };
  const { id: pipelineId } = await rpc('pipelines/create', pipeline, Id);
  const { statuses } = await rpc('pipelines/choices', {}, Choices);
  const name = `Refund ${unique()}`;

  const statusId = statuses.find(
    (status) => status.pipelineId === pipelineId && status.name === 'New',
  )?.id;

  await rpc('tickets/create', { pipelineId, statusId, name }, Id);
  await page.goto(`/frontline/tickets?pipeline=${pipelineId}`);
  await expect(page.getByRole('region', { name: 'New' })).toContainText(name);

  // Its status icon moves it to another group; New, now empty, hides.
  await pick(page, page.getByRole('button', { name: `Status of ${name}` }), 'Open');
  await expect(page.getByRole('region', { name: 'Open' })).toContainText(name);
  await expect(page.getByRole('region', { name: 'New' })).toBeHidden();

  // Its priority icon and its avatar set those.
  await pick(page, page.getByRole('button', { name: `Priority of ${name}` }), 'Critical');
  await expect(page.getByRole('button', { name: `Priority of ${name}: Critical` })).toBeVisible();
  await page.getByRole('button', { name: `Assignee of ${name}` }).click();
  // The first row is No assignee, then the signed-in member.
  await page.getByRole('option').nth(1).click();
  await expect(
    page.getByRole('button', { name: new RegExp(`^Assignee of ${name}: `) }),
  ).toBeVisible();

  // The changes are saved: a reload shows them.
  await page.reload();
  await expect(page.getByRole('region', { name: 'Open' })).toContainText(name);
  await expect(page.getByRole('button', { name: `Priority of ${name}: Critical` })).toBeVisible();
  await expect(
    page.getByRole('button', { name: new RegExp(`^Assignee of ${name}: `) }),
  ).toBeVisible();

  // j focuses the first row's name and x picks it, as in Operation's list; Escape clears it.
  await page.keyboard.press('j');
  await expect(page.getByRole('button', { name: new RegExp(`^\\S*\\s?${name}$`) })).toBeFocused();
  await page.keyboard.press('x');
  await expect(page.getByRole('checkbox', { name: `Select ${name}` })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('checkbox', { name: `Select ${name}` })).not.toBeChecked();
});

test('switching pipelines and going back clears the bulk targets', async ({
  page,
  api,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const { id: channelId } = await rpc('channels/create', { name: `Support ${unique()}` }, Id);

  const create = async () => {
    const name = `Returns ${unique()}`;
    const { id } = await rpc('pipelines/create', { channelId, name }, Id);
    const ticket = `Refund ${unique()}`;

    await rpc('tickets/create', { pipelineId: id, name: ticket }, Id);

    return { id, name, ticket };
  };

  const first = await create();
  const second = await create();
  const archive = page.getByRole('button', { name: 'Archive', exact: true });
  const checkbox = (name: string) => page.getByRole('checkbox', { name: `Select ${name}` });

  await page.goto(`/frontline/tickets?pipeline=${first.id}`);
  await checkbox(first.ticket).click();
  await expect(archive).toBeVisible();
  await page.getByRole('link', { name: second.name, exact: true }).click();
  await expect(checkbox(second.ticket)).not.toBeChecked();
  await expect(archive).toBeHidden();
  await page.keyboard.press('j');
  await page.keyboard.press('x');
  await expect(checkbox(second.ticket)).toBeChecked();
  await page.goBack();
  await expect(page).toHaveURL(`/frontline/tickets?pipeline=${first.id}`);
  await expect(checkbox(first.ticket)).not.toBeChecked();
  await expect(archive).toBeHidden();
  await page.goForward();
  await expect(page).toHaveURL(`/frontline/tickets?pipeline=${second.id}`);
  await expect(checkbox(second.ticket)).not.toBeChecked();
  await expect(archive).toBeHidden();

  await page.setViewportSize({ width: 920, height: 740 });
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: second.name })
    .click();
  await expect(page).toHaveURL(`/frontline/tickets?pipeline=${second.id}`);
  await expect(checkbox(second.ticket)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 740 });
  await checkbox(second.ticket).click();
  const remove = page.getByRole('button', { name: 'Delete', exact: true });

  await remove.scrollIntoViewIfNeeded();
  await expect(archive).toBeInViewport();
  await expect(remove).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

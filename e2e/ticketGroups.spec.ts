import { z } from 'zod';
import { expect, Id, pluginApi, recordPanel, test, unique } from './fixtures.ts';

/** A pipeline's statuses, by name. */
const Choices = z.object({
  statuses: z.array(z.object({ id: z.string(), pipelineId: z.string(), name: z.string() })),
});

/** The group header's fold button: the status's name and its count. */
const header = (count: number) => new RegExp(`^New\\s*${count}$`);

test('each status of the list loads its own tickets, more on Load more', async ({
  page,
  api,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const { id: channelId } = await rpc('channels/create', { name: `Support ${unique()}` }, Id);
  const pipeline = { channelId, name: `Returns ${unique()}` };
  const { id: pipelineId } = await rpc('pipelines/create', pipeline, Id);
  const { statuses } = await rpc('pipelines/choices', {}, Choices);

  const statusId = (name: string) =>
    statuses.find((status) => status.pipelineId === pipelineId && status.name === name)?.id;

  // The closed ticket changed first, so New's oldest ticket is the one past its first page.
  const closed = `Closed ${unique()}`;

  await rpc('tickets/create', { pipelineId, statusId: statusId('Closed'), name: closed }, Id);

  for (let index = 0; index < 11; index += 1) {
    await rpc(
      'tickets/create',
      { pipelineId, statusId: statusId('New'), name: `Ask ${index}` },
      Id,
    );
  }

  await page.goto(`/frontline/tickets?pipeline=${pipelineId}`);

  const fresh = page.getByRole('region', { name: 'New' });

  await expect(page.getByRole('region', { name: 'Closed' })).toContainText(closed);
  await expect(fresh.getByRole('button', { name: header(11) })).toBeVisible();
  await expect(fresh.getByRole('listitem')).toHaveCount(10);

  // Scrolling to the group's end loads nothing; its button loads the next page.
  await fresh.getByRole('checkbox', { name: 'Select Ask 10', exact: true }).click();
  await fresh.getByRole('listitem').last().scrollIntoViewIfNeeded();
  await expect(fresh.getByRole('listitem')).toHaveCount(10);
  await fresh.getByRole('button', { name: 'Load more' }).click();
  await expect(fresh.getByRole('listitem')).toHaveCount(11);
  await expect(fresh.getByRole('button', { name: 'Load more' })).toBeHidden();
  await expect(page.getByText('1 selected')).toBeVisible();

  // Full view unmounts the list. Back and closing the panel both keep the second page in view.
  const oldest = fresh.getByRole('button', { name: 'Ask 0', exact: true });
  const panel = recordPanel(page);

  await oldest.click();
  await panel.getByRole('button', { name: 'Open full view' }).click();
  await expect(oldest).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/frontline\/tickets\?pipeline=/);
  await expect(oldest).toBeInViewport();
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(oldest).toBeInViewport();

  // A folded group keeps its count and shows no rows; unfolded, it shows them again.
  await fresh.getByRole('button', { name: header(11) }).click();
  await expect(fresh.getByRole('listitem')).toHaveCount(0);
  await expect(page.getByText('1 selected')).toBeHidden();
  await fresh.getByRole('button', { name: header(11) }).click();
  await expect(fresh.getByRole('listitem')).toHaveCount(11);
});

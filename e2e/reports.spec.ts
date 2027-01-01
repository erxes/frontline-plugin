import { z } from 'zod';
import {
  addTiles,
  callProLine,
  confirmDelete,
  expect,
  expectPage,
  Id,
  messengerIn,
  pick,
  pluginApi,
  test,
  tileOf,
  unique,
  visitorOf,
} from './fixtures.ts';

test('call, ticket and conversation tiles on the home dashboard count the period, and keep their place', async ({
  page,
  api,
}) => {
  const caller = `9911${String(Date.now()).slice(-4)}`;
  const post = await callProLine(api, page.request, `7555${String(Date.now()).slice(-4)}`);

  // The caller calls three times: two answered, one missed, so they top the numbers.
  for (const disp of ['ANSWERED', 'ANSWERED', 'NO ANSWER']) {
    const call = `r-${unique()}`;

    await post(call, caller, 'RINGING');
    await post(call, caller, disp);
  }

  await addTiles(page, [
    'Top numbers',
    'Call summary',
    'Ticket summary',
    'Conversations over time',
    'Facebook and Instagram summary',
    'Facebook and Instagram over time',
  ]);

  const numbers = tileOf(page, 'Top numbers');
  const row = numbers.getByRole('row').filter({ hasText: caller });

  await expect(row.getByRole('cell')).toHaveText([caller, '3', '2', '1']);
  await expect(tileOf(page, 'Call summary')).toContainText('Service level');
  await expect(tileOf(page, 'Ticket summary')).toContainText('Overdue now');
  await expect(tileOf(page, 'Conversations over time').getByRole('alert')).toHaveCount(0);
  await expect(tileOf(page, 'Facebook and Instagram summary')).toContainText(
    'Direct conversations',
  );
  await expect(tileOf(page, 'Facebook and Instagram over time').getByRole('alert')).toHaveCount(0);

  // Each tile picks its own period; today's calls are in the last 7 days too.
  await numbers.getByRole('button', { name: '7d', exact: true }).click();
  await expect(numbers.getByRole('button', { name: '7d', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(row.getByRole('cell')).toHaveText([caller, '3', '2', '1']);

  // Core keeps the layout, so the tiles are still there after a reload.
  await page.reload();
  await expect(row).toBeVisible();
  await expect(tileOf(page, 'Ticket summary')).toBeVisible();

  // The sidebar's Reports group unfolds to the overview: its headline numbers, then a card per report.
  await page.goto('/frontline/inbox');
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await expectPage(page, 'Overview');
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('Unresolved now');
  await expect(tileOf(page, 'Conversations started')).toBeVisible();

  // The call page counts the same calls, and lists them.
  await page.goto('/frontline/reports/call');
  await expectPage(page, 'Call center');
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('Service level');
  await expect(
    tileOf(page, 'Top numbers').getByRole('row').filter({ hasText: caller }).getByRole('cell'),
  ).toHaveText([caller, '3', '2', '1']);
  // The missed call ended as it rang, so it was never offered to an agent: no breach, and its
  // reason says so.
  await pick(
    page,
    tileOf(page, 'Why calls were missed').getByRole('combobox', { name: 'Chart type' }),
    'Table',
  );
  await expect(
    tileOf(page, 'Why calls were missed').getByRole('row').filter({ hasText: 'Hung up within' }),
  ).toBeVisible();
  await expect(
    tileOf(page, 'Calls nobody served').getByRole('row').filter({ hasText: caller }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: 'Calls', exact: true }).getByRole('row').filter({
      hasText: caller,
    }),
  ).toHaveCount(3);

  await page.goto('/frontline/reports/facebook');
  await expectPage(page, 'Facebook and Instagram');
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('Direct conversations');
});

test('a custom overview period uses both calendar clicks', async ({ page }) => {
  await page.goto('/frontline/reports');
  const summary = page.getByRole('region', { name: 'Summary' });
  const period = summary.getByRole('combobox', { name: 'Period' });
  await pick(page, period, 'Custom');
  const dates = summary.getByRole('button', { name: /Custom/ });
  await dates.click();
  const calendar = page.getByRole('grid');
  await calendar.getByRole('button').filter({ hasText: /^10$/ }).click();
  await calendar.getByRole('button').filter({ hasText: /^13$/ }).click();
  await expect(summary.getByLabel('From time')).toHaveValue('00:00');
  await expect(summary.getByLabel('To time')).toHaveValue('00:00');
  await dates.click();
  await calendar.getByRole('button').filter({ hasText: /^12$/ }).click();
  await page.keyboard.press('Escape');
  await expect(dates).toHaveText(/10.*13/);
  await pick(page, period, 'Last year');
  await pick(page, period, 'Custom');
  await expect(dates).toHaveText(/Jan 1, .*Dec 31,/);
});

test('a failed overview chart retries only its own period', async ({ page }) => {
  await page.goto('/frontline/reports');
  const summary = page.getByRole('region', { name: 'Summary' });
  const chart = tileOf(page, 'Conversations started');
  await expect(summary).toContainText('Unresolved now');
  const periods: string[] = [];
  await page.route('**/rpc/reports/conversations', async (route) => {
    const body = z
      .object({ json: z.object({ from: z.string() }) })
      .parse(route.request().postDataJSON());

    periods.push(body.json.from);

    if (periods.length === 1) await route.fulfill({ status: 500, body: 'Report timed out' });
    else await route.continue();
  });
  await pick(page, chart.getByRole('combobox', { name: 'Period' }), 'Last 7 days');
  await expect(chart.getByRole('alert')).toBeVisible();
  await expect(summary).toContainText('Unresolved now');
  await chart.getByRole('button', { name: 'Try again' }).click();
  await expect(chart.getByRole('alert')).toBeHidden();
  expect(periods).toEqual([periods[0], periods[0]]);
});

test('a ticket tile number opens the tickets it counts', async ({ page, api, request }) => {
  const rpc = await pluginApi(api, request);
  const { id: channelId } = await rpc('channels/create', { name: `Counted ${unique()}` }, Id);
  const pipeline = `Counted ${unique()}`;

  const { id: pipelineId } = await rpc('pipelines/create', { channelId, name: pipeline }, Id);

  const { statuses } = await rpc(
    'pipelines/choices',
    {},
    z.object({
      statuses: z.array(z.object({ id: z.string(), pipelineId: z.string(), type: z.number() })),
    }),
  );

  const [first, done] = [1, 4].map(
    (type) =>
      statuses.find((status) => status.pipelineId === pipelineId && status.type === type)?.id ?? '',
  );

  const [open, resolved] = [`Open ${unique()}`, `Resolved ${unique()}`];

  await rpc('tickets/create', { pipelineId, statusId: first, name: open }, Id);
  await rpc('tickets/create', { pipelineId, statusId: done, name: resolved }, Id);

  await addTiles(page, ['Ticket summary']);

  const tile = tileOf(page, 'Ticket summary');

  await pick(page, tile.getByRole('combobox', { name: 'Pipeline' }), pipeline);
  await expect(tile.getByRole('link', { name: 'Created: 2' })).toBeVisible();

  // Open now leads to the pipeline's tickets in an open status: only the first.
  await tile.getByRole('link', { name: 'Open now: 1' }).click();
  await expect(page).toHaveURL(/\/frontline\/tickets\?/);

  // A ticket by its name, which opens it; its row's pickers name it too.
  const ticket = (name: string) =>
    page.getByRole('link', { name: new RegExp(`^\\S*\\s?${name}$`) });

  await expect(ticket(open)).toBeVisible();
  await expect(ticket(resolved)).toHaveCount(0);

  // Created leads to both.
  await page.goBack();
  await expect(page).toHaveURL('/');
  await tileOf(page, 'Ticket summary').getByRole('link', { name: 'Created: 2' }).click();
  await expect(ticket(open)).toBeVisible();
  await expect(ticket(resolved)).toBeVisible();
});

test('a conversation tile number opens the conversations it counts in the inbox', async ({
  page,
  api,
  plugin,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const question = `Counted ${unique()}`;
  const visitor = await visitorOf(request, plugin, await messengerIn(rpc, { welcome: 'Hi' }));
  const conversationId = await visitor.write(question);

  // Resolved, so it shows only where the link names every status.
  await rpc('conversations/setStatus', { ids: [conversationId], status: 'resolved' }, z.array(Id));

  await addTiles(page, ['Conversation summary', 'Conversations by source']);

  // Each starts on the home dashboard, so a Back still on its way never reads the inbox.
  const opens = async (tile: string, link: RegExp) => {
    await expect(page).toHaveURL('/');
    await tileOf(page, tile).getByRole('link', { name: link }).click();
    await expect(page).toHaveURL(/\/frontline\/inbox/);
  };

  await opens('Conversation summary', /^Started: /);
  await expect(page.getByText(question)).toBeVisible();

  await page.goBack();
  await opens('Conversation summary', /^Resolved: /);
  await expect(page.getByText(question)).toBeVisible();

  // Unresolved now is the inbox as it opens, which leaves the resolved question out.
  await page.goBack();
  await opens('Conversation summary', /^Unresolved now: /);
  await expect(page.getByText(/^\d+ records?$/)).toBeVisible();
  await expect(page.getByText(question)).toHaveCount(0);

  await page.goBack();
  await opens('Conversations by source', /^Messenger/);
  await expect(page.getByText(question)).toBeVisible();
});

test('a conversation tile counts the one channel a member picks, keeps the pick and opens its inbox', async ({
  page,
  api,
  request,
  plugin,
}) => {
  const rpc = await pluginApi(api, request);
  const name = `Picked ${unique()}`;
  const { id } = await rpc('channels/create', { name }, Id);
  const hello = `Hello ${unique()}`;

  // The pick shows once there are two channels to pick from.
  await rpc('channels/create', { name: `Other ${unique()}` }, Id);

  await (
    await visitorOf(request, plugin, await messengerIn(rpc, { welcome: 'Hi' }, id))
  ).write(hello);

  await addTiles(page, ['Conversation summary']);
  await pick(
    page,
    tileOf(page, 'Conversation summary').getByRole('combobox', { name: 'Channel' }),
    name,
  );
  await expect(tileOf(page, 'Conversation summary')).toContainText(
    /Started\s*1\s*Resolved\s*0\s*Unresolved now\s*1/,
  );

  await page.reload();
  await expect(
    tileOf(page, 'Conversation summary').getByRole('combobox', { name: 'Channel' }),
  ).toHaveText(name);

  // Its numbers open the inbox narrowed to that channel too.
  await tileOf(page, 'Conversation summary')
    .getByRole('link', { name: /^Started: / })
    .click();
  await expect(page).toHaveURL(new RegExp(id));
  await expect(page.getByText(hello)).toBeVisible();
});

test('a member without the call permission sees the refusal in the call tile', async ({
  newMember,
}) => {
  const { page } = await newMember(['team.view']);

  await addTiles(page, ['Call summary']);

  await expect(tileOf(page, 'Call summary').getByRole('alert')).toHaveText(
    'You need the frontline.call.view permission',
  );
});

test('a ticket report card changes its chart, downloads, lists its tickets and saves as a chart for everyone', async ({
  page,
  api,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const channel = await rpc('channels/create', { name: `Charted ${unique()}` }, Id);

  const { id: pipelineId } = await rpc(
    'pipelines/create',
    { channelId: channel.id, name: `Charted ${unique()}` },
    Id,
  );

  const name = `Charted ${unique()}`;
  const ticket = await rpc('tickets/create', { pipelineId, name }, Id);

  await page.goto('/frontline/reports/ticket');
  await expectPage(page, 'Ticket');
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('Overdue now');

  const pagePeriod = page
    .getByRole('region', { name: 'Summary' })
    .getByRole('combobox', { name: 'Period' });

  const list = page.getByRole('region', { name: 'Tickets', exact: true });
  const listPeriod = list.getByRole('combobox', { name: 'Period' });
  await pick(page, pagePeriod, 'Last 7 days');
  await expect(listPeriod).toHaveText('Last 7 days');
  await pick(page, listPeriod, 'Today');
  await pick(page, pagePeriod, 'Last 90 days');
  await expect(listPeriod).toHaveText('Today');
  await list.getByRole('button', { name: 'Use page period' }).press('Enter');
  await expect(listPeriod).toHaveText('Last 90 days');

  // The list card names the period's tickets, and its first cell opens one in the side panel.
  await list.getByRole('link', { name, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(ticket.id));
  await page.keyboard.press('Escape');

  // A card draws as another chart, and downloads its numbers. Charts saved before this run sit
  // after the built-in card, so it is the first.
  const cards = page.getByRole('region', { name: 'Tickets by priority', exact: true });
  const card = cards.first();

  await pick(page, card.getByRole('combobox', { name: 'Chart type' }), 'Table');
  await expect(card.getByRole('table')).toBeVisible();

  const download = page.waitForEvent('download');

  await card.getByRole('button', { name: 'Download', exact: true }).click();
  await page.getByRole('option', { name: 'Download CSV' }).click();
  expect((await download).suggestedFilename()).toBe('Tickets by priority.csv');

  // Saved, it is one more card that outlives a reload, until a member removes it.
  const before = await cards.count();

  await card.getByRole('button', { name: 'Tickets by priority actions' }).click();
  await page.getByRole('option', { name: 'Save as a chart' }).click();
  await expect(cards).toHaveCount(before + 1);

  await page.reload();
  await expect(cards).toHaveCount(before + 1);
  await expect(cards.last().getByRole('table')).toBeVisible();
  await pick(page, pagePeriod, 'Today');
  await expect(card.getByRole('combobox', { name: 'Period' })).toHaveText('Today');
  await expect(cards.last().getByRole('combobox', { name: 'Period' })).toHaveText('Last 90 days');

  await cards.last().getByRole('button', { name: 'Tickets by priority actions' }).click();
  await page.getByRole('option', { name: 'Remove chart' }).click();
  await confirmDelete(page);
  await expect(cards).toHaveCount(before);
});

test('a member without the permissions is refused each report card', async ({ newMember }) => {
  const { page } = await newMember(['team.view']);

  await page.goto('/frontline/reports/call');
  await expect(tileOf(page, 'Top numbers').getByRole('alert')).toHaveText(
    'You need the frontline.call.view permission',
  );

  await page.goto('/frontline/reports/ticket');
  await expect(tileOf(page, 'Tickets by priority').getByRole('alert')).toContainText(
    'You need the frontline.channel.view permission',
  );
});

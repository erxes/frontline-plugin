import { z } from 'zod';
import {
  createChannel,
  expect,
  expectAccessible,
  Id,
  INBOX,
  messengerIn,
  pick,
  pluginApi,
  recordPanel,
  recordPath,
  type Rpc,
  test,
  unique,
  visitorOf,
} from './fixtures.ts';
import { channelSections } from './channelSettings.ts';

/*
 * The channels, pipelines, tickets and settings screens through axe, in light and dark, by
 * a11y.spec.ts's rules: at most three axe passes a test, and records made through the API
 * unless their screen is the one under test.
 */

const SETTINGS = '/frontline/settings';

/** A channel with one pipeline, made through the API, by name and id. */
const pipelineIn = async (rpc: Rpc) => {
  const channel = { name: `Support ${unique()}` };
  const { id: channelId } = await rpc('channels/create', channel, Id);
  const pipeline = { channelId, name: `Returns ${unique()}` };
  const { id } = await rpc('pipelines/create', pipeline, Id);

  return { channel: channel.name, channelId, name: pipeline.name, id };
};

test('a channel and its members', async ({ page }) => {
  const panel = recordPanel(page);

  await page.goto(recordPath(`${SETTINGS}/channels`, 'frontline:channel'));
  await expectAccessible(page, panel.getByLabel('Name'));
  await createChannel(page);
  await expectAccessible(page, channelSections(page));
  await channelSections(page).getByRole('link', { name: 'Members' }).click();
  await expectAccessible(page, page.getByRole('link', { name: 'Manage channel members' }));
  await page.getByRole('link', { name: 'Manage channel members' }).click();
  await expectAccessible(page, page.getByRole('combobox', { name: 'Role: Admin' }));
});

test('queue history and the reason for an automatic pause', async ({ page }) => {
  const agent = {
    id: 'operator',
    extension: '4001',
    accountId: 'desk',
    status: 'paused',
    cause: 'offline',
  };

  const board = {
    name: 'Reception',
    accountName: 'Main line',
    queue: '6500',
    totalCalls: 21,
    answeredCalls: 17,
    abandonedCalls: 4,
    transferredCalls: 1,
    avgWait: 12,
    avgTalk: 90,
    slaRate: 81,
    live: {
      agents: [{ ...agent, name: 'Alex', answered: 8, abandoned: 2, talkSeconds: 640 }],
      waiting: [],
      talking: [],
    },
    history: [
      { ...agent, createdAt: '2026-11-15T04:30:00Z' },
      {
        ...agent,
        id: 'previous',
        createdAt: '2026-11-15T04:10:00Z',
        cause: 'member',
        reason: 'Lunch',
      },
    ],
  };

  await page.route('**/rpc/calls/queues/get', (route) => route.fulfill({ json: { json: board } }));
  await page.route('**/rpc/calls/agents/mine', (route) =>
    route.fulfill({ json: { json: [agent] } }),
  );
  await page.goto('/frontline/calls/queues/desk');
  const row = page.getByRole('row').filter({ hasText: 'Alex' });
  await row.getByText(/Phone offline for two minutes/).click();
  await expectAccessible(page, row.getByText(/Lunch/));
  await page.goto('/frontline/calls/phone');
  await expectAccessible(page, page.getByRole('button', { name: 'Resume calls (4001)' }));
  await expect(page.getByText('Phone offline for two minutes')).toBeVisible();
});

test('channel account health opens for account viewers only', async ({
  page,
  api,
  request,
  newMember,
}) => {
  const viewer = await newMember(['frontline.channel.view']);
  const rpc = await pluginApi(api, request);

  const { id: channelId } = await rpc(
    'channels/create',
    { name: unique(), memberIds: [viewer.id] },
    Id,
  );

  const phone = `7558${String(Date.now()).slice(-4)}`;
  await rpc('integrations/callpro/connect', { phone, channelId }, Id);
  const path = `${SETTINGS}/channels/${channelId}/integrations/callpro`;
  const name = `Account health for ${phone}`;

  await page.goto(path);
  const health = page.getByRole('button', { name });
  await expectAccessible(page, health);
  await health.click();
  await expectAccessible(page, recordPanel(page).getByText('Checked at'));
  await expect(recordPanel(page).getByText('Missed call SMS')).toBeVisible();

  await viewer.page.goto(path);
  await expect(viewer.page.getByRole('button', { name: new RegExp(phone) })).toBeVisible();
  await expect(viewer.page.getByRole('button', { name })).toBeHidden();
  await expect(viewer.page.getByText('Active', { exact: true })).toBeHidden();
});

test("a channel's response templates", async ({ page, api, request }) => {
  const rpc = await pluginApi(api, request);
  const { id } = await rpc('channels/create', { name: `Support ${unique()}` }, Id);
  const panel = recordPanel(page);
  const content = panel.getByRole('textbox', { name: 'Content' });

  await page.goto(`${SETTINGS}/channels/${id}/templates/all`);
  await page.getByRole('button', { name: 'Create response template' }).first().click();
  await panel.getByLabel('Name').fill('Greeting');
  await content.fill('Hello, thanks for writing to us.');
  await expectAccessible(page, content);
  await panel.getByRole('button', { name: 'Create response template' }).click();
  await expectAccessible(page, page.getByRole('row', { name: /Greeting/ }));
});

test("a pipeline's draft and the pipeline it saves", async ({ page, api, request }) => {
  const rpc = await pluginApi(api, request);
  const { id } = await rpc('channels/create', { name: `Support ${unique()}` }, Id);
  const panel = recordPanel(page);

  await page.goto(`${SETTINGS}/channels/${id}/pipelines/all`);
  await page.getByRole('button', { name: 'Create pipeline' }).first().click();
  await panel.getByLabel('Name').fill(`Returns ${unique()}`);
  await expectAccessible(page, panel.getByLabel('Name'));
  await panel.getByRole('button', { name: 'Create pipeline' }).click();
  await expectAccessible(page, panel.getByRole('button', { name: /^Ticket number/ }));
});

test("a pipeline's statuses, SLA and permissions", async ({ page, api, request }) => {
  const pipeline = await pipelineIn(await pluginApi(api, request));
  const list = `${SETTINGS}/channels/${pipeline.channelId}/pipelines/all`;
  const panel = recordPanel(page);

  await page.goto(recordPath(list, 'frontline:pipeline', pipeline.id));
  await panel.getByRole('tab', { name: 'Ticket statuses' }).click();
  await expectAccessible(page, panel.getByRole('region', { name: 'Open' }));
  await panel.getByRole('tab', { name: 'SLA' }).click();
  await panel.getByRole('switch', { name: 'Keep an SLA' }).click();
  await expectAccessible(page, panel.getByRole('button', { name: /^Warn before/ }));
  await panel.getByRole('tab', { name: 'Permissions' }).click();
  await panel.getByRole('switch', { name: 'New is private' }).click();
  await expectAccessible(page, panel.getByText('Who sees it'));
});

test("a pipeline's public tickets", async ({ page, api, request }) => {
  const pipeline = await pipelineIn(await pluginApi(api, request));
  const list = `${SETTINGS}/channels/${pipeline.channelId}/pipelines/all`;
  const label = `Street ${unique()}`;
  const recordType = 'frontline.ticket';

  const group = await api.dataFieldGroups.create({
    recordType,
    label,
    code: `street${unique()}`,
    appliesTo: { pipeline: [pipeline.id] },
  });

  const key = `street${unique()}`;

  await api.dataFields.create({ recordType, groupId: group.id, key, label, type: 'text' });

  const panel = recordPanel(page);
  const confirm = page.getByRole('alertdialog').getByRole('button', { name: 'Show publicly' });

  await page.goto(recordPath(list, 'frontline:pipeline', pipeline.id));
  await panel.getByRole('tab', { name: 'Permissions' }).click();
  await panel.getByRole('switch', { name: /^Show tickets of/ }).click();
  await expectAccessible(page, confirm);
  await confirm.click();
  await expectAccessible(page, panel.getByText(/\/api\/public\//));
  await expectAccessible(page, panel.getByRole('switch', { name: `Show ${label} publicly` }));
});

test("a pipeline's portals and a ticket to show publicly", async ({ page, api, request }) => {
  const rpc = await pluginApi(api, request);
  const pipeline = await pipelineIn(rpc);
  const list = `${SETTINGS}/channels/${pipeline.channelId}/pipelines/all`;
  const portal = { name: `City app ${unique()}` };
  const panel = recordPanel(page);

  await api.portals.create(portal);
  await rpc('pipelines/update', { id: pipeline.id, publicTickets: true }, z.unknown());

  const ticket = await rpc('tickets/create', { pipelineId: pipeline.id, name: 'Light' }, Id);

  await page.goto(recordPath(list, 'frontline:pipeline', pipeline.id));
  await panel.getByRole('tab', { name: 'Permissions' }).click();

  const customers = { name: `Customers of ${portal.name} file tickets` };

  await panel.getByRole('switch', customers).scrollIntoViewIfNeeded();
  await expectAccessible(page, panel.getByRole('switch', customers));
  await page.goto(recordPath('/frontline/tickets', 'frontline:ticket', ticket.id));
  await expectAccessible(page, panel.getByRole('switch', { name: 'Show publicly' }));
});

test("a ticket's draft, the ticket it saves and its activity", async ({ page, api, request }) => {
  const { channel, name: pipeline, id } = await pipelineIn(await pluginApi(api, request));
  const panel = recordPanel(page);
  const name = `Refund ${unique()}`;

  await page.goto(`/frontline/tickets?pipeline=${id}`);
  await page.getByRole('button', { name: 'Create ticket' }).first().click();
  await pick(page, panel.getByRole('combobox', { name: 'Pipeline' }), `${channel} › ${pipeline}`);
  await panel.getByLabel('Name').fill(name);
  await expectAccessible(page, panel.getByLabel('Name'));
  await panel.getByRole('button', { name: 'Create ticket' }).click();
  await expectAccessible(page, panel.getByRole('button', { name: `Name ${name}` }));
  await panel.getByRole('tab', { name: 'Activity' }).click();
  await expectAccessible(page, panel.getByText(`Created ${name} in New`));
});

test("a ticket's comments for its customer", async ({ page, api, request }) => {
  const rpc = await pluginApi(api, request);
  const pipeline = await pipelineIn(rpc);
  const { id } = await rpc('tickets/create', { pipelineId: pipeline.id, name: unique() }, Id);
  const panel = recordPanel(page);

  await rpc('tickets/addComment', { ticketId: id, body: 'A new zip is on its way.' }, Id);
  await page.goto(recordPath('/frontline/tickets', 'frontline:ticket', id));
  await panel.getByRole('tab', { name: 'Comments' }).click();
  await expectAccessible(page, panel.getByText('A new zip is on its way.'));

  // On a public ticket, with a comment everyone reads.
  await rpc('pipelines/update', { id: pipeline.id, publicTickets: true }, Id);
  await rpc('tickets/addComment', { ticketId: id, body: 'Anyone else?', isPublic: true }, Id);
  await page.reload();
  await panel.getByRole('tab', { name: 'Comments' }).click();
  await panel.getByRole('switch', { name: 'Show publicly' }).click();
  await expectAccessible(page, panel.getByText('Anyone else?'));
});

test('a ticket drafted from a conversation', async ({ page, api, plugin, request }) => {
  const rpc = await pluginApi(api, request);
  const pipeline = await pipelineIn(rpc);
  const key = await messengerIn(rpc, { welcome: 'Hi' }, pipeline.channelId);
  const panel = recordPanel(page);

  const visitor = await visitorOf(request, plugin, key, {
    email: `${unique()}@e2e.test`,
    firstName: `Ada ${unique()}`,
  });

  const conversationId = await visitor.write(`Where is my order ${unique()}`);

  await page.goto(`${INBOX}?conversationId=${conversationId}`);
  await page
    .getByRole('region', { name: 'Conversation' })
    .getByRole('button', { name: 'Create ticket' })
    .click();
  await expectAccessible(page, panel.getByLabel('Name'));
});

test('tickets in the list, the board and the table', async ({ page, api, request }) => {
  const rpc = await pluginApi(api, request);
  const pipeline = await pipelineIn(rpc);
  const name = `Refund ${unique()}`;

  // The sidebar lists pipelines once there are two, so axe checks its links with one active.
  await rpc('pipelines/create', { channelId: pipeline.channelId, name: unique() }, Id);
  await rpc('tickets/create', { pipelineId: pipeline.id, name }, Id);
  await page.goto(`/frontline/tickets?pipeline=${pipeline.id}`);

  // The row's name: its pickers' screen-reader names hold it too.
  const row = page.getByRole('region', { name: 'New' }).getByRole('button', {
    name: new RegExp(`^\\S*\\s?${name}$`),
  });

  await expectAccessible(page, row);

  for (const display of ['Board', 'Table']) {
    await page.getByRole('button', { name: 'Display' }).click();
    await page.getByRole('button', { name: display, exact: true }).click();
    await page.keyboard.press('Escape');
    await expectAccessible(page, page.getByRole('button', { name, exact: true }));
  }
});

test('tags and their sheet', async ({ page }) => {
  const sheet = page.getByRole('dialog');
  const tag = `VIP ${unique()}`;

  await page.goto(`${SETTINGS}/tags`);
  await page.getByRole('button', { name: 'Add tag' }).first().click();
  await sheet.getByLabel('Name', { exact: true }).fill(tag);
  await expectAccessible(page, sheet.getByLabel('Name', { exact: true }));
  await sheet.getByRole('button', { name: 'Create' }).click();
  await expectAccessible(page, page.getByRole('row', { name: new RegExp(tag) }));
});

test("Telegram's accounts in core's Integrations, and a Telegram bot drafted", async ({ page }) => {
  await page.goto('/settings/integrations/frontline.telegram?tab=accounts');
  await expectAccessible(page, page.getByRole('button', { name: 'Connect', exact: true }));
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expectAccessible(page, recordPanel(page).getByLabel('Bot token'));
});

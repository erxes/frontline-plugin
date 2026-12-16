import type { Page } from '@playwright/test';
import {
  callProLine,
  expect,
  expectPage,
  filterBy,
  Id,
  pluginApi,
  recordPanel,
  recordPath,
  test,
  unique,
} from './fixtures.ts';

const HISTORY = '/frontline/calls/history';
const PHONE = '/frontline/calls/phone';
const CALLBACKS = '/frontline/calls/callbacks';

test('calls from a phone line show in the call history as they happen, and open in the side panel', async ({
  page,
  api,
  request,
}) => {
  const answered = `9911${String(Date.now()).slice(-4)}`;
  const missed = `8800${String(Date.now()).slice(-4)}`;
  const later = `9500${String(Date.now()).slice(-4)}`;
  const post = await callProLine(api, page.request, `7555${String(Date.now()).slice(-4)}`);

  await post(`a-${unique()}`, missed, 'NO ANSWER');

  const call = `b-${unique()}`;

  await post(call, answered, 'RINGING');
  await post(call, answered, 'ANSWERED');

  // Calls opens on its history.
  await page.goto('/frontline/calls');
  await expect(page).toHaveURL(new RegExp(`${HISTORY}$`));

  const rowOf = (phone: string) => page.getByRole('row').filter({ hasText: phone });

  await expect(rowOf(answered)).toContainText('Answered');
  await expect(rowOf(missed)).toContainText('Missed');

  // A call that comes in while the page is open shows without a reload, and rings over the page
  // until CallPro posts how it ended.
  const ringing = `c-${unique()}`;
  const ringCard = page.getByRole('region', { name: 'Incoming call' }).filter({ hasText: later });

  await post(ringing, later, 'RINGING');
  await expect(rowOf(later)).toContainText('Ringing');
  await expect(ringCard).toBeVisible();
  await post(ringing, later, 'NO ANSWER');
  await expect(rowOf(later)).toContainText('Missed');
  await expect(ringCard).toHaveCount(0);

  // The filter keeps the missed calls, and survives a reload.
  await filterBy(page, 'Status', 'Missed');
  await expect(rowOf(missed)).toBeVisible();
  await expect(rowOf(answered)).toHaveCount(0);
  await page.reload();
  await expect(rowOf(missed)).toBeVisible();
  await expect(rowOf(answered)).toHaveCount(0);

  // The answered call opens in core's side panel, with its fields and its conversation. The
  // conversation tag exists before the page loads, as the page keeps the tag list it loaded.
  const tag = `Sale ${unique()}`;

  await (
    await pluginApi(api, request)
  )('tags/create', { type: 'conversation', name: tag }, Id);
  await page.goto(HISTORY);
  await rowOf(answered)
    .getByRole('button', { name: new RegExp(answered) })
    .first()
    .click();

  const panel = recordPanel(page);

  await expect(panel).toContainText('Answered');
  await expect(panel).toContainText('Incoming');
  await expect(panel).toContainText('No recording');
  await expect(panel.getByRole('link', { name: 'Open in inbox' })).toBeVisible();

  // A tag picked in the panel tags the call's conversation: it shows on the call's row, the filter
  // narrows to it, and the inbox shows it on the conversation.
  await panel.getByText('No tags').click();
  await page.getByRole('option', { name: tag, exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(rowOf(answered)).toContainText(tag);
  await filterBy(page, 'Tags', tag);
  await expect(rowOf(answered)).toBeVisible();
  await expect(rowOf(missed)).toHaveCount(0);
  await rowOf(answered)
    .getByRole('button', { name: new RegExp(answered) })
    .first()
    .click();

  await panel.getByRole('link', { name: 'Open in inbox' }).click();
  await expect(page).toHaveURL(/\/frontline\/inbox\?conversationId=/);
  await expectPage(page, 'Inbox');
  await expect(page.getByText(`Incoming call from ${answered}`).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Edit tags/ })).toContainText(tag);

  // The call shows above the thread: how it ended, its recording and Call back, and it opens the
  // call's own panel with its times.
  const callCard = page.getByRole('region', { name: 'Call', exact: true });

  await expect(callCard).toContainText('Answered');
  await expect(callCard).toContainText('No recording');
  await expect(callCard.getByRole('button', { name: /Call back/ })).toBeVisible();
  await callCard.getByRole('button', { name: 'Open the call' }).click();
  await expect(recordPanel(page)).toContainText('Answered');
  await expect(recordPanel(page)).toContainText('No recording');

  // The conversation's own panel, which the customer's opens, shows the call and its recording.
  const conversationId = new URL(page.url()).searchParams.get('conversationId') ?? '';

  await page.goto(recordPath(HISTORY, 'frontline:conversation', conversationId));

  const conversationPanel = recordPanel(page);

  await expect(conversationPanel.getByRole('heading', { name: 'Call', exact: true })).toBeVisible();
  await expect(conversationPanel).toContainText('Answered');
  await expect(conversationPanel).toContainText('No recording');
  await conversationPanel.getByRole('button', { name: 'Open the call' }).click();
  await expect(recordPanel(page)).toContainText('Incoming');
});

test('callers nobody talked to wait in Callbacks until someone does', async ({ page, api }) => {
  const caller = `8812${String(Date.now()).slice(-4)}`;
  const reached = `9512${String(Date.now()).slice(-4)}`;
  const post = await callProLine(api, page.request, `7558${String(Date.now()).slice(-4)}`);

  await post(`a-${unique()}`, caller, 'NO ANSWER');
  await post(`b-${unique()}`, caller, 'NO ANSWER');
  await post(`c-${unique()}`, reached, 'ANSWERED');

  await page.goto(CALLBACKS);
  await expectPage(page, 'Callbacks');
  await expect(page.getByText('Waiting since', { exact: true }).first()).toBeVisible();

  // A row by its Call back button: the customer's cell shows the number once core answers.
  const rowOf = (phone: string) =>
    page.getByRole('row').filter({ has: page.getByRole('button', { name: `Call back ${phone}` }) });

  // One row a caller, with how often they rang; an answered caller has none.
  await expect(rowOf(caller)).toHaveCount(1);
  await expect(rowOf(caller)).toContainText('2');
  await expect(rowOf(reached)).toHaveCount(0);
  // Calling back needs a softphone on the line.
  await expect(rowOf(caller).getByRole('button', { name: `Call back ${caller}` })).toBeDisabled();

  // Someone talks to the caller: the row goes without a reload.
  await post(`d-${unique()}`, caller, 'ANSWERED');
  await expect(rowOf(caller)).toHaveCount(0);
});

test('the queues dashboard lists the queues of the PBXs the member answers', async ({ page }) => {
  // The old dashboard's address opens the queues.
  await page.goto('/frontline/calls/dashboard');
  await expect(page).toHaveURL(/\/frontline\/calls\/queues$/);
  await expect(page.getByText('No queues yet')).toBeVisible();
});

/** The softphone's ask for the member's SIP lines, which core's floating widget makes on load. */
const linesAsked = (page: Page) =>
  page.waitForResponse((response) => response.url().includes('/rpc/calls/phone/lines'));

test('keypad, contacts and callbacks confirm the number on the right line', async ({ page }) => {
  const lines = ['Main', 'Sales', 'Away'].map((name, i) => ({
    accountId: name,
    name,
    extension: String(4001 + i),
    password: 'test',
    webSocketUrl: `wss://${name.toLowerCase()}.invalid/ws`,
  }));

  const calls = ['Sales', 'Away'].map((accountId, i) => ({
    id: accountId,
    accountId,
    customerId: accountId,
    customerPhone: `+976 (88) 12-000${i}`,
    direction: 'incoming',
    status: 'missed',
    durationSec: null,
    startedAt: new Date().toISOString(),
  }));

  const data = [{ id: 'ann', firstName: 'Ann', primaryPhone: '9912 0002' }];
  await page.route('**/rpc/calls/phone/lines', (route) => route.fulfill({ json: { json: lines } }));
  await page.route('**/rpc/calls/phone/iceServers', (route) =>
    route.fulfill({ json: { json: [] } }),
  );
  await page.route('**/rpc/calls/list', (route) => route.fulfill({ json: { json: { calls } } }));
  await page.route('**/core/v1/customers?*', (route) => route.fulfill({ json: { data } }));
  // Only registration is answered. No socket connects to a phone exchange.
  const invites: string[] = [];
  await page.routeWebSocket('wss://*.invalid/ws', (socket) => {
    socket.onMessage((message) => {
      if (typeof message !== 'string') return;

      if (message.startsWith('INVITE ')) invites.push(message);

      if (!message.startsWith('REGISTER ')) return;
      const status = socket.url().includes('away.') ? '403 Forbidden' : '200 OK';
      socket.send(message.replace(/^REGISTER [^\r]+/, 'SIP/2.0 ' + status));
    });
  });

  await page.goto(PHONE);
  const input = page.getByRole('textbox', { name: 'Phone number' });
  const review = page.getByRole('alertdialog');
  const cancel = review.getByRole('button', { name: 'Cancel' });
  await input.fill('9911-2233');
  await expect(page.getByRole('button', { name: 'Call', exact: true })).toBeEnabled();
  await input.press('Enter');
  await expect(review).toContainText('Call 99112233 from Main, ext. 4001?');
  await cancel.click();
  await page.getByRole('tab', { name: 'Contacts' }).click();
  await page.getByRole('button', { name: /Ann.*9912/ }).click();
  await expect(review).toContainText('Call 99120002 from Main, ext. 4001?');
  await cancel.click();
  await page.getByRole('tab', { name: 'Recent calls' }).click();
  await page.getByRole('button', { name: /Call back.*0000/ }).click();
  await expect(review).toContainText('Call +97688120000 from Sales, ext. 4002?');
  await cancel.click();
  await page.getByRole('tab', { name: 'Recent calls' }).click();
  await page.getByRole('button', { name: /Call back.*0001/ }).click();
  await expect(page.getByText('Offline', { exact: true }).first()).toBeVisible();
  await page.getByRole('tab', { name: 'Recent calls' }).click();
  await expect(page.getByRole('button', { name: /Offline.*Call back.*0001/ })).toBeDisabled();
  await expect(review).toHaveCount(0);
  expect(invites).toEqual([]);
});

test('the softphone asks for the SIP lines of the member on every page, and shows none without one', async ({
  page,
}) => {
  const asked = linesAsked(page);

  await page.goto('/frontline/inbox');

  const lines = await asked;

  expect(lines.status()).toBe(200);
  expect(await lines.json()).toMatchObject({ json: [] });
  await expect(page.getByRole('button', { name: 'Phone', exact: true })).toHaveCount(0);

  await page.goto(PHONE);
  await expect(page.getByText('You have no phone line')).toBeVisible();
});

test('a member without the call permission is refused the calls', async ({ newMember }) => {
  const { page } = await newMember(['team.view']);
  const asked = linesAsked(page);

  await page.goto('/frontline/inbox');
  expect((await asked).status()).toBe(403);
  await expect(page.getByRole('button', { name: 'Phone', exact: true })).toHaveCount(0);

  await page.goto(HISTORY);
  await expect(page.getByText('You need the frontline.call.view permission')).toBeVisible();

  await page.goto('/frontline/calls/queues');
  await expect(page.getByText('You need the frontline.call.view permission')).toBeVisible();

  await page.goto(CALLBACKS);
  await expect(page.getByText('You need the frontline.call.view permission')).toBeVisible();

  await page.goto(PHONE);
  await expect(page.getByText('You need the frontline.call.view permission')).toBeVisible();
});

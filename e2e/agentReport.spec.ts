import { z } from 'zod';
import { expect, expectPage, messengerIn, pluginApi, test, unique, visitorOf } from './fixtures.ts';

const Asked = z.object({
  json: z.object({ outcome: z.string().optional(), agentId: z.string().optional() }),
});

// The stack has no AI provider, so no agent answers there: the counts are given, and the
// conversation they lead to is real.
test('the AI agents report counts what agents finished alone, and lists the conversations behind each number', async ({
  page,
  api,
  plugin,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const visitor = await visitorOf(request, plugin, await messengerIn(rpc, {}));
  const conversationId = await visitor.write(`Opening hours ${unique()}`);
  const at = new Date().toISOString();
  const asked: unknown[] = [];

  const report = {
    taken: 4,
    finished: 2,
    person: 1,
    ongoing: 1,
    countedSince: at,
    agents: [
      { agentId: 'seller', name: 'Seller', taken: 3, finished: 2, person: 1, ongoing: 0 },
      { agentId: 'gone', name: null, taken: 1, finished: 0, person: 0, ongoing: 1 },
    ],
  };

  const session = {
    id: 'session',
    conversationId,
    agentId: 'seller',
    agentName: 'Seller',
    outcome: 'finished',
    customerId: 'none',
    content: 'We open at nine',
    channelName: 'Site',
    kind: 'messenger',
    createdAt: at,
    lastAnsweredAt: at,
    personAt: null,
    resolvedAt: null,
  };

  await page.route('**/rpc/reports/agents', (route) =>
    route.fulfill({ json: { json: report, meta: [[1, 'countedSince']] } }),
  );

  await page.route('**/rpc/reports/agentSessions', async (route) => {
    asked.push(Asked.parse(route.request().postDataJSON()).json);

    await route.fulfill({
      json: {
        json: { sessions: [session], nextCursor: null },
        meta: [
          [1, 'sessions', 0, 'createdAt'],
          [1, 'sessions', 0, 'lastAnsweredAt'],
        ],
      },
    });
  });

  // The sidebar's Reports group, open on its pages, leads to it.
  await page.goto('/frontline/reports');
  await page.locator('a[href$="/frontline/reports/agents"]').click();
  await expectPage(page, 'AI agents');

  const summary = page.getByRole('region', { name: 'Summary' });
  const list = page.getByRole('region', { name: 'Conversations', exact: true });

  await expect(summary).toContainText('of 4 conversations');
  await expect(summary).toContainText('no person stepped in');
  await expect(page.getByRole('region', { name: 'By agent' })).toContainText('Deleted agent');

  await summary.getByRole('link', { name: 'Finished without a person: 2' }).first().click();
  await expect(list.getByRole('heading')).toHaveText('Finished without a person');
  await expect.poll(() => asked.at(-1)).toEqual({ outcome: 'finished' });

  await page.getByRole('link', { name: 'Seller, A person stepped in: 1' }).click();
  await expect(list.getByRole('heading')).toHaveText('Seller · A person stepped in');
  await expect.poll(() => asked.at(-1)).toEqual({ outcome: 'person', agentId: 'seller' });

  // The number picked is in the address, so Back returns to the one before.
  await page.goBack();
  await expect(list.getByRole('heading')).toHaveText('Finished without a person');

  await list.getByRole('row').nth(1).getByRole('button').click();
  await expect(page).toHaveURL(new RegExp(conversationId));
});

test('a member who may not read the inbox is refused the AI agents report', async ({
  newMember,
}) => {
  const { page } = await newMember(['team.view']);

  await page.goto('/frontline/reports/agents');
  await expect(page.getByRole('region', { name: 'Summary' }).getByRole('alert')).toContainText(
    'You need the frontline.inbox.view permission',
  );
});

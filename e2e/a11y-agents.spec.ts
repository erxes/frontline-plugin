import { z } from 'zod';
import {
  expectAccessible,
  Id,
  INBOX,
  knowledgeBase,
  messengerIn,
  pluginApi,
  recordPanel,
  test,
  unique,
} from './fixtures.ts';

const Keyed = z.array(z.object({ id: z.string(), publicKey: z.string() }));

test('the AI agents, one of them, and the one that answers a messenger', async ({
  page,
  api,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const name = `Seller ${unique()}`;
  const topicId = await knowledgeBase(rpc, `Help ${unique()}`);
  const { id } = await rpc('agents/create', { name, instructions: 'Answer short.' }, Id);
  const key = await messengerIn(rpc, {});

  const messenger = (await rpc('integrations/list', {}, Keyed)).find(
    ({ publicKey }) => publicKey === key,
  );

  await rpc('agents/attach', { id, topicId }, z.unknown());
  const pick = { id: messenger?.id, agentId: id };

  const { reviewed } = await rpc(
    'integrations/reviewAgent',
    pick,
    z.object({ reviewed: z.string() }),
  );

  await rpc('integrations/setAgent', { ...pick, reviewed }, z.unknown());

  await page.goto('/frontline/agents');
  await expectAccessible(page, page.getByRole('link', { name, exact: true }));

  await page.goto(`/frontline/agents/${id}`);
  await expectAccessible(page, page.getByRole('combobox', { name: 'Business app' }));

  await page.goto(`${INBOX}?panel=/detail/frontline:integration/${messenger?.id}`);
  await recordPanel(page).getByRole('tab', { name: 'AI agent' }).click();
  await expectAccessible(
    page,
    recordPanel(page).getByRole('combobox', { name: 'Answers again after' }),
  );

  // A schedule shows its business days, hours and time zone.
  await recordPanel(page).getByRole('combobox', { name: 'Works' }).click();
  await page.getByRole('option', { name: 'After hours only' }).click();
  await expectAccessible(page, recordPanel(page).getByRole('combobox', { name: 'Time zone' }));
});

test('the report of what agents achieved', async ({ page, api, request }) => {
  const rpc = await pluginApi(api, request);

  await rpc('agents/create', { name: `Seller ${unique()}`, instructions: 'Hi.' }, Id);
  await page.goto('/frontline/reports/agents');
  await expectAccessible(page, page.getByText('No AI agent answered a conversation'));

  // One the agent finished, which the stack, without an AI provider, can only be given.
  await page.route('**/rpc/reports/agents', (route) => {
    const counts = { taken: 2, finished: 1, person: 1, ongoing: 0 };
    const agents = ['one', 'two'].map((agentId) => ({ ...counts, agentId, name: agentId }));

    return route.fulfill({ json: { json: { ...counts, agents, countedSince: null } } });
  });
  await page.reload();
  await expectAccessible(page, page.getByRole('region', { name: 'By agent' }));
});

test("an agent's evals, and the past chats they come from", async ({ page, api, request }) => {
  const rpc = await pluginApi(api, request);

  const { id } = await rpc(
    'agents/create',
    { name: `Seller ${unique()}`, instructions: 'Hi.' },
    Id,
  );

  await rpc(
    'agents/evals/createCases',
    { agentId: id, cases: [{ title: 'Delivery', customerMessage: 'How long is delivery?' }] },
    z.unknown(),
  );

  await page.goto(`/frontline/agents/${id}/evals`);
  await expectAccessible(page, page.getByText('How long is delivery?'));

  await page.goto(`/frontline/agents/${id}/evals/mine`);
  await expectAccessible(page, page.getByRole('combobox', { name: 'Channel' }));
});

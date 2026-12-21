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

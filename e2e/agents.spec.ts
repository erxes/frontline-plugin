import { z } from 'zod';
import {
  confirmDelete,
  expect,
  expectPage,
  Id,
  knowledgeBase,
  messengerIn,
  pick,
  pluginApi,
  recordPanel,
  test,
  ticketPortal,
  unique,
} from './fixtures.ts';
import { pdf } from './pdf.ts';

const AGENTS = '/frontline/agents';

const Integrations = z.array(z.object({ id: z.string(), publicKey: z.string() }));

test('review sources before enabling a new agent', async ({ page, api, request }) => {
  const rpc = await pluginApi(api, request);
  const topic = `Help ${unique()}`;
  const name = `Seller ${unique()}`;
  const panel = recordPanel(page);

  await knowledgeBase(rpc, topic);

  const key = await messengerIn(rpc, {});

  const messenger = (await rpc('integrations/list', {}, Integrations)).find(
    ({ publicKey }) => publicKey === key,
  );

  await page.goto('/frontline/inbox');
  await page.getByRole('link', { name: 'AI agents', exact: true }).click();
  await page.getByRole('button', { name: 'Create agent' }).click();

  // A starter fills the form in; the member's own name replaces its. The stack has no portal,
  // so a shop agent is saved only once the member agrees it can't read prices.
  await page.getByRole('button', { name: 'Shop', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Instructions' })).toHaveValue(/online shop/);
  await expect(page.getByText(/Connect a store, hotel or tour portal/)).toBeVisible();
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Save anyway' }).click();
  await expectPage(page, name);
  await expect(page.getByText('Missing portal')).toBeVisible();

  // Save stays on a phone's screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeInViewport({
    ratio: 1,
  });
  await page.setViewportSize({ width: 1280, height: 720 });

  const known = page.getByRole('list', { name: 'Knowledge' }).getByRole('listitem');

  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByPlaceholder('Knowledge base or article').fill(topic);
  await page.getByRole('option', { name: topic }).click();
  await expect(known).toContainText(`${topic}1 article`);

  // An article is found by its words, and listed under the knowledge base.
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByPlaceholder('Knowledge base or article').fill('Refunds');
  await page.getByRole('option', { name: 'Refunds' }).first().click();
  await expect(known).toHaveCount(2);
  await page.getByRole('button', { name: 'Remove Refunds' }).click();
  await expect(known).toHaveCount(1);

  // A file is read into an article of its own.
  await page.locator('input[type="file"]').setInputFiles(pdf('Prices.pdf', 'Jacket 189000'));
  await expect(known.filter({ hasText: 'Prices' })).toContainText('2 words · read');
  await page.getByRole('button', { name: 'Remove Prices' }).click();
  await expect(known).toHaveCount(1);

  // The stack has no AI provider, so Try it shows why nothing answers, to each message.
  const ask = page.getByRole('textbox', { name: 'Ask as a customer' });
  const refusals = page.getByRole('list', { name: 'Try it' }).getByRole('alert');

  await ask.fill('Do you ship?');
  await ask.press('Enter');
  await expect(refusals).toHaveCount(1);
  await expect(ask).toHaveValue('');
  await ask.fill('And abroad?');
  await ask.press('Enter');
  await expect(refusals).toHaveCount(2);

  // The messenger's AI agent tab has people answer first until the agent is picked there.
  await page.goto(`/frontline/inbox?panel=/detail/frontline:integration/${messenger?.id}&tab=bot`);
  await panel.getByRole('tab', { name: 'AI agent' }).click();
  const agent = panel.getByRole('combobox', { name: /^Agent/ });
  const review = page.getByRole('alertdialog');

  for (const action of ['Cancel', 'Enable answers']) {
    if (!(await agent.isVisible()))
      await panel.getByRole('button', { name: 'Autopilot', exact: true }).click();
    await expect(agent.or(review)).toBeVisible();

    if (await agent.isVisible()) {
      await agent.click();
      await page.getByRole('option', { name, exact: true }).click();
    }

    await expect(review).toContainText(topic);
    await expect(panel.getByRole('combobox', { name: 'Answers again after' })).toBeHidden();
    await review.getByRole('button', { name: action }).click();
  }

  await expect(agent).toHaveText(name);
  await expect(panel.getByRole('combobox', { name: 'Answers again after' })).toBeVisible();
  await panel.getByRole('link', { name: `Open ${name}` }).click();

  // Its page counts the messenger, and the × gives it back to people.
  await expectPage(page, name);
  await expect(page.getByText('● Live on 1 integration', { exact: true })).toBeVisible();
  await expect(page.getByText('Autopilot', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove' }).last().click();
  await expect(page.getByText('Not live', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'AI agent actions' }).click();
  await page.getByRole('option', { name: 'Delete' }).click();
  await confirmDelete(page);
  await expectPage(page, 'AI agents');
  await expect(page.getByRole('link', { name, exact: true })).toBeHidden();
});

test('the owner says what an agent may do itself, and a member without the right only reads it', async ({
  page,
  api,
  newMember,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const agent = { name: `Clerk ${unique()}`, instructions: 'Answer short.' };
  const portalId = await ticketPortal(api, rpc);
  const { id } = await rpc('agents/create', { ...agent, portalId }, Id);
  const files = { name: 'File a ticket for the customer: the agent' };
  const rule = page.getByRole('combobox', files);

  // Whatever has no rule asks a person first.
  await page.goto(`${AGENTS}/${id}`);
  await expect(rule).toHaveText('asks a person first');
  await pick(page, rule, 'does it itself');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(rule).toHaveText('does it itself');

  const reader = await newMember(['frontline.integration.view', 'frontline.inbox.view']);

  await reader.page.goto(`${AGENTS}/${id}`);
  await expect(reader.page.getByRole('combobox', files)).toHaveText('does it itself');
  await expect(reader.page.getByRole('combobox', files)).toBeDisabled();
});

test('a member who can’t manage integrations only reads the agents, and one without them sees none', async ({
  api,
  newMember,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const name = `Reader ${unique()}`;

  await rpc('agents/create', { name, instructions: 'Answer short.' }, Id);

  const reader = await newMember(['frontline.integration.view', 'frontline.inbox.view']);

  await reader.page.goto(AGENTS);
  await expect(reader.page.getByRole('button', { name: 'Create agent' })).toBeHidden();
  await reader.page.getByRole('link', { name, exact: true }).click();
  await expect(reader.page.getByRole('textbox', { name: 'Instructions' })).toBeDisabled();
  await expect(reader.page.getByRole('button', { name: 'Save', exact: true })).toBeHidden();

  const stranger = await newMember(['frontline.inbox.view']);

  await stranger.page.goto(AGENTS);
  await expect(stranger.page.getByRole('alert')).toContainText('permission');
  await expect(stranger.page.getByRole('link', { name: 'AI agents', exact: true })).toHaveCount(1);
});

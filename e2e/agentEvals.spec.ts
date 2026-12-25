import { coreClient, expect, expectPage, Id, pick, pluginApi, test, unique } from './fixtures.ts';

const evalsOf = (id: string) => `/frontline/agents/${id}/evals`;

test("write an agent's eval cases, check them and run them", async ({ page, api, request }) => {
  const rpc = await pluginApi(api, request);
  const name = `Seller ${unique()}`;
  const { id } = await rpc('agents/create', { name, instructions: 'Answer short.' }, Id);
  const channel = `Empty ${unique()}`;

  await rpc('channels/create', { name: channel }, Id);

  await page.goto(`/frontline/agents/${id}`);
  await page.getByRole('link', { name: 'Evals' }).click();
  await expectPage(page, 'Evals');

  await page.getByRole('textbox', { name: 'Title' }).fill('Delivery');
  await page.getByRole('textbox', { name: 'Customer message' }).fill('How long is delivery?');
  await page.getByRole('button', { name: 'Add case' }).click();

  const delivery = page.getByRole('listitem').filter({ hasText: 'How long is delivery?' });

  await expect(delivery).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Cases (1)' })).toBeVisible();

  // A check shows as a chip on its case.
  await delivery.getByRole('button', { name: 'Check', exact: true }).click();
  await page.getByRole('textbox', { name: 'Phrase' }).fill('days');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(delivery).toContainText('Says “days”');

  // The stack has no AI provider, so the run ends with the case failed or the run saying why.
  await page.getByRole('button', { name: 'Run evals' }).click();
  await expect(page.getByText(/^(Completed|Failed)$/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Run evals' })).toBeEnabled();

  // A channel without chats has nothing to offer, whatever other specs left behind.
  await page.getByRole('link', { name: 'From past chats' }).click();
  await expectPage(page, 'From past chats');
  await pick(page, page.getByRole('combobox', { name: 'Channel' }), channel);
  await expect(page.getByText('No new chats to learn from')).toBeVisible();
});

test('past chats leave My inbox out until a member picks it, then say who sees the cases', async ({
  newMember,
  baseURL,
}) => {
  const { page } = await newMember([
    'team.view',
    'frontline.channel.view',
    'frontline.inbox.view',
    'frontline.integration.view',
    'frontline.integration.manage',
  ]);

  const rpc = await pluginApi(coreClient(page.request, baseURL), page.request);
  const agent = { name: `Seller ${unique()}`, instructions: 'Hi.' };
  const { id } = await rpc('agents/create', agent, Id);

  await rpc('channels/personal', undefined, Id);
  await page.goto(`${evalsOf(id)}/mine`);

  const channel = page.getByRole('combobox', { name: 'Channel' });
  const shared = page.getByText('Colleagues who manage integrations will see the cases you add.');

  await expect(channel).toHaveText('All team channels');
  await expect(shared).toHaveCount(0);
  await pick(page, channel, 'My inbox');
  await expect(shared).toBeVisible();
});

test('a member who cannot manage integrations is refused the evals', async ({
  api,
  request,
  newMember,
}) => {
  const rpc = await pluginApi(api, request);

  const { id } = await rpc(
    'agents/create',
    { name: `Seller ${unique()}`, instructions: 'Hi.' },
    Id,
  );

  const { page } = await newMember(['team.view', 'frontline.integration.view']);

  await page.goto(evalsOf(id));
  await expect(
    page.getByText('You need the frontline.integration.manage permission').first(),
  ).toBeVisible();
});

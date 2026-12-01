import { expect, expectAccessible, Id, pluginApi, recordPanel, test, unique } from './fixtures.ts';

test('a channel’s Forms lists its own forms, and New form there drafts one in it', async ({
  page,
  api,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const panel = recordPanel(page);
  const mine = { name: `Support ${unique()}`, form: `Own ${unique()}` };
  const other = `Elsewhere ${unique()}`;
  const { id } = await rpc('channels/create', { name: mine.name }, Id);
  const elsewhere = await rpc('channels/create', { name: `Sales ${unique()}` }, Id);

  await rpc('forms/create', { channelId: id, name: mine.form }, Id);
  await rpc('forms/create', { channelId: elsewhere.id, name: other }, Id);

  // The channel unfolds to its forms in the sidebar.
  await page.goto(`/frontline/channels/${id}/inbox`);
  await page.locator(`a[href="/frontline/channels/${id}/forms"]`).click();
  await expect(page).toHaveURL(new RegExp(`/frontline/channels/${id}/forms$`));
  await expectAccessible(page, page.getByText(mine.form));
  await expect(page.getByText(other)).toBeHidden();

  // New form starts in the channel.
  await page.getByRole('button', { name: 'New form' }).first().click();
  await expect(panel.getByRole('combobox', { name: 'Channel' })).toContainText(mine.name);
});

test('a member without frontline permissions is refused a channel’s forms', async ({
  api,
  request,
  newMember,
}) => {
  const rpc = await pluginApi(api, request);
  const { id } = await rpc('channels/create', { name: `Support ${unique()}` }, Id);
  const member = (await newMember(['team.view'])).page;

  await member.goto(`/frontline/channels/${id}/forms`);
  await expect(member.getByText('You need the frontline.channel.view permission')).toBeVisible();
});

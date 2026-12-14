import { expect, expectAccessible, Id, pluginApi, recordPanel, test, unique } from './fixtures.ts';

test('a channel’s settings list its own forms, and Create form there drafts one in it', async ({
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

  // The channel's menu in the sidebar opens its forms, in its settings.
  await page.goto(`/frontline/channels/${id}/inbox`);
  await page.getByRole('button', { name: `${mine.name} actions` }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: 'Forms' }).click();
  await expect(page).toHaveURL(new RegExp(`/frontline/settings/channels/${id}/forms$`));
  await expectAccessible(page, page.getByRole('link', { name: mine.form }));
  await expect(page.getByText(other)).toBeHidden();

  // The channel's old forms address leads there too.
  await page.goto(`/frontline/channels/${id}/forms`);
  await expect(page).toHaveURL(new RegExp(`/frontline/settings/channels/${id}/forms$`));

  // Create form starts in the channel.
  await page.getByRole('button', { name: 'Create form' }).first().click();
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

  await member.goto(`/frontline/settings/channels/${id}/forms`);
  await expect(member.getByText('You need the frontline.channel.view permission')).toBeVisible();
});

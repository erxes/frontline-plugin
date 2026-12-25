import {
  expect,
  expectAccessible,
  expectPage,
  filterBy,
  Id,
  pluginApi,
  recordPanel,
  test,
  unique,
} from './fixtures.ts';
import { FORMS } from './formVisitor.ts';

test('Back restores the row in both forms views, and another filter clears the selection', async ({
  page,
  api,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const suffix = unique();
  const channel = `Support ${suffix}`;
  const { id: channelId } = await rpc('channels/create', { name: channel }, Id);

  for (let index = 0; index < 20; index += 1)
    await rpc('forms/create', { channelId, name: `Request ${index} ${suffix}` }, Id);

  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto(`${FORMS}?searchValue=${suffix}`);
  const name = `Request 0 ${suffix}`;
  const oldest = page.getByRole('link', { name, exact: true });

  for (const view of ['List', 'Table']) {
    await page.getByRole('button', { name: 'Display' }).click();
    await page.getByRole('button', { name: view, exact: true }).click();
    await page.keyboard.press('Escape');
    const row = page.getByRole(view === 'List' ? 'listitem' : 'row').filter({ has: oldest });
    const pick = row.getByRole('checkbox');

    await expect(oldest).toBeVisible();
    await expect(oldest).not.toBeInViewport();
    await oldest.scrollIntoViewIfNeeded();
    await pick.click();
    await expect(page.getByText('1 selected')).toBeVisible();
    await filterBy(page, 'Channel', channel);
    await expect(pick).not.toBeChecked();
    await oldest.scrollIntoViewIfNeeded();
    await expect(oldest).toBeInViewport();
    await oldest.click();
    await expect(page.getByRole('navigation', { name: 'Form' }).getByText(name)).toBeVisible();
    await page.goBack();
    // The form's page links its own name too: read the row once the list is back.
    await expectPage(page, 'Forms');
    await expect(oldest).toBeInViewport();
    await page.getByRole('button', { name: 'Remove Channel filter' }).click();
  }
});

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

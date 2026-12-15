import { expect, Id, INBOX, messengerIn, pluginApi, test, unique, visitorOf } from './fixtures.ts';

test('a member far down the inbox goes back to the newest conversations at once', async ({
  api,
  page,
  plugin,
  request,
}) => {
  const suffix = unique();
  const rpc = await pluginApi(api, request);
  const { id } = await rpc('channels/create', { name: `Support ${suffix}` }, Id);
  const channelPath = `/frontline/channels/${id}/inbox`;
  const key = await messengerIn(rpc, {}, id);

  for (let start = 0; start < 60; start += 20) {
    const visitor = await visitorOf(request, plugin, key);

    for (let index = start; index < start + 20; index += 1)
      await visitor.write(`Question ${index} ${suffix}`);
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${channelPath}?${new URLSearchParams({ searchValue: suffix })}`);

  const conversations = page.getByRole('list', { name: 'Conversations' });

  const question = (index: number) =>
    conversations.getByRole('button', { name: new RegExp(`Question ${index} ${suffix}`) });

  const back = page.getByRole('button', { name: 'Back to top' });

  await expect(question(59)).toBeVisible();
  await expect(back).toBeHidden();

  // Appending a page must leave the reader at the end of the first page.
  const height = () => conversations.evaluate((list) => list.clientHeight);
  const firstPage = await height();
  await question(59).hover();
  await page.mouse.wheel(0, firstPage);
  await expect.poll(height).toBeGreaterThan(firstPage);
  await expect(question(12)).toBeInViewport();
  await expect(back).toBeVisible();

  const top = async () => (await question(12).boundingBox())?.y;
  const before = await top();
  await (await visitorOf(request, plugin, key)).write(`Question 60 ${suffix}`);
  await expect(page.getByText('61 records')).toBeVisible();
  await expect.poll(top).toBe(before);

  await question(12).hover();
  await page.mouse.wheel(0, firstPage);
  await expect(question(0)).toBeInViewport({ ratio: 1 });
  await question(0).click({ position: { x: 90, y: 50 } });
  await expect(question(0)).toHaveAttribute('aria-current', 'true');

  // Reload drops the cached pages and does not run React's unmount cleanup.
  await page.reload();
  await expect(question(0)).toBeInViewport();

  // The host remounts the team's list on Back. Its search and scroll position survive.
  const team = page.getByRole('link', { name: /^Team inbox/ });
  await team.click();
  await expect(page).toHaveURL(new RegExp(`${INBOX}$`));
  await expect(team).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(suffix));
  // The unfiltered list can still show Back to top while the saved thread is loading.
  await expect(question(0)).toHaveAttribute('aria-current', 'true');
  await expect(back).toBeVisible();
  await back.click();

  await expect(question(60)).toBeInViewport();
  await expect(back).toBeHidden();
});

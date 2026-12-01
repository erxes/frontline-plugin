import type { Page } from '@playwright/test';
import {
  confirmDelete,
  expect,
  expectAccessible,
  Id,
  pluginApi,
  test,
  unique,
} from './fixtures.ts';

const SURVEYS = '/frontline/surveys';

const STEPS = [{ question: 'How did we do?', options: [{ text: 'Great' }, { text: 'Poor' }] }];

/** The column of the survey page's sections. */
const sections = (page: Page) => page.getByRole('navigation', { name: 'Survey' });

test('an admin sets a survey up on its page and reads its results and activity', async ({
  page,
  api,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const { id: channelId } = await rpc('channels/create', { name: `Support ${unique()}` }, Id);
  const title = `Rate us ${unique()}`;
  const survey = await rpc('surveys/create', { channelId, title, steps: STEPS }, Id);
  const renamed = `${title} again`;

  // The old builder address opens the page at its questions.
  await page.goto(`${SURVEYS}/${survey.id}/builder`);
  await expect(page).toHaveURL(new RegExp(`${SURVEYS}/${survey.id}$`));
  await expect(page.getByRole('region', { name: 'How did we do?', exact: true })).toBeVisible();

  // Its settings are one form, saved once; a duration out of range is refused under its field.
  await sections(page).getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);

  const hours = page.getByRole('spinbutton', { name: 'Open for (hours)' });

  await page.getByRole('textbox', { name: 'Title', exact: true }).fill(renamed);
  await hours.fill('1000');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Up to 768 whole hours')).toBeVisible();
  await hours.fill('48');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Survey saved')).toBeVisible();
  await expect(sections(page).getByText(renamed)).toBeVisible();
  await page.reload();
  await expect(hours).toHaveValue('48');
  await expectAccessible(page, hours);

  // Results count the voters and each option's share.
  await sections(page)
    .getByRole('link', { name: /^Results/ })
    .click();
  await expect(page.getByText('0 voters')).toBeVisible();
  await expect(page.getByText('Great', { exact: true })).toBeVisible();

  // Activity is core's timeline of the survey.
  await sections(page).getByRole('link', { name: 'Activity' }).click();
  await expect(page.getByText(`Created ${title}`)).toBeVisible();
  await expect(page.getByText('Changed title, duration')).toBeVisible();
});

test("the page's menu archives, reactivates and deletes the survey", async ({
  page,
  api,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const { id: channelId } = await rpc('channels/create', { name: `Support ${unique()}` }, Id);
  const title = `Poll ${unique()}`;
  const survey = await rpc('surveys/create', { channelId, title, steps: STEPS }, Id);
  const menu = page.getByRole('button', { name: 'Survey actions' });

  await page.goto(`${SURVEYS}/${survey.id}/results`);
  await expect(sections(page).getByText('Active', { exact: true })).toBeVisible();

  // The menu holds what the section column doesn't: moves between statuses, and delete.
  await menu.click();
  await expect(page.getByRole('option', { name: 'Results' })).toBeHidden();
  await page.getByRole('option', { name: 'Archive' }).click();
  await expect(sections(page).getByText('Archived', { exact: true })).toBeVisible();
  await menu.click();
  await page.getByRole('option', { name: 'Activate' }).click();
  await expect(sections(page).getByText('Active', { exact: true })).toBeVisible();

  await menu.click();
  await page.getByRole('option', { name: 'Delete' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Delete this survey and its votes?');
  await confirmDelete(page);
  await expect(page).toHaveURL(new RegExp(`${SURVEYS}$`));
  await expect(page.getByRole('link', { name: title, exact: true })).toBeHidden();
});

test("a member outside the survey's channel, or without frontline permissions, is refused its page", async ({
  api,
  request,
  newMember,
}) => {
  const rpc = await pluginApi(api, request);
  const { id: channelId } = await rpc('channels/create', { name: `Support ${unique()}` }, Id);
  const title = `Private ${unique()}`;
  const survey = await rpc('surveys/create', { channelId, title, steps: STEPS }, Id);
  const outsider = await newMember(['frontline.channel.view']);
  const stranger = await newMember(['team.view']);

  await outsider.page.goto(`${SURVEYS}/${survey.id}`);
  await expect(outsider.page.getByText('Could not load this page')).toBeVisible();
  await expect(sections(outsider.page)).toBeHidden();
  await expect(outsider.page.getByText(title)).toBeHidden();

  await stranger.page.goto(`${SURVEYS}/${survey.id}/settings`);
  await expect(
    stranger.page.getByText('You need the frontline.channel.view permission'),
  ).toBeVisible();
});

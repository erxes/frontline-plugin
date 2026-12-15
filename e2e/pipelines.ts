import type { Page } from '@playwright/test';
import { channelSections } from './channelSettings.ts';
import { createChannel, expect, expectPage, recordPanel, unique } from './fixtures.ts';

/** Creates a channel, with `memberName` in it when given, and opens its pipelines list. */
export const openChannelPipelines = async (page: Page, memberName?: string) => {
  const channel = await createChannel(page, memberName);

  await channelSections(page).getByRole('link', { name: 'Pipelines' }).click();
  await page.getByRole('link', { name: 'Manage channel pipelines' }).click();
  await expect(page.getByText('No pipelines yet')).toBeVisible();

  return channel;
};

/** Drafts a pipeline in core's side panel from the list's header and saves it into the record. */
export const createPipeline = async (page: Page, name = `Returns ${unique()}`) => {
  const panel = recordPanel(page);

  await page.getByRole('button', { name: 'Create pipeline' }).first().click();
  // The draft replaces whatever record the panel held, whose fields also match Name.
  await expect(panel.getByRole('button', { name: 'Create pipeline' })).toBeVisible();
  await panel.getByLabel('Name').fill(name);
  await panel.getByRole('button', { name: 'Create pipeline' }).click();
  await expect(panel.getByRole('button', { name: `Name ${name}` })).toBeVisible();

  return name;
};

/**
 * Opens one pipeline's tickets from its link under Tickets in the sidebar. Past eight pipelines
 * the sidebar folds the rest under a filter box, which finds it.
 */
export const openPipeline = async (page: Page, pipeline: string) => {
  await page.goto('/frontline/tickets');
  const sidebar = page.getByRole('complementary').first();
  const link = sidebar.getByRole('link', { name: pipeline, exact: true });
  const filter = sidebar.getByRole('searchbox', { name: 'Filter pipelines' });

  await expect(link.or(filter).first()).toBeVisible();

  if (await filter.isVisible()) await filter.fill(pipeline);
  await link.click();
  await expect(page).toHaveURL(/[?&]pipeline=/);
  await expectPage(page, pipeline);
};

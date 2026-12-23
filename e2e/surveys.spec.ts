import type { Page } from '@playwright/test';
import {
  confirmDelete,
  expect,
  expectAccessible,
  Id,
  INBOX,
  messengerIn,
  moveByKeys,
  openMessenger,
  pick,
  pluginApi,
  recordPanel,
  test,
  unique,
} from './fixtures.ts';
import { createPipeline, openChannelPipelines } from './pipelines.ts';

const SURVEYS = '/frontline/surveys';

/**
 * Drafts a survey in `channel` with one question and its options and creates it, which opens its
 * page, then goes back to the list.
 */
const newSurvey = async (page: Page, channel: string, title: string) => {
  const panel = recordPanel(page);

  await page.goto(SURVEYS);
  await page.getByRole('button', { name: 'Create survey' }).first().click();
  await pick(page, panel.getByRole('combobox', { name: 'Channel' }), channel);
  await panel.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
  await panel.getByRole('textbox', { name: 'Question', exact: true }).fill('How did we do?');

  for (const option of ['Great', 'Fine', 'Poor']) {
    await panel.getByPlaceholder('Type an option and press Enter').fill(option);
    await page.keyboard.press('Enter');
  }

  await panel.getByRole('button', { name: 'Create survey' }).click();
  await expect(page).toHaveURL(new RegExp(`${SURVEYS}/[^/?]+$`));
  await expect(page.getByRole('navigation', { name: 'Survey' }).getByText(title)).toBeVisible();
  await page.goto(SURVEYS);
  // The pointer, left where Create survey was, would hover a row of the list.
  await page.mouse.move(0, 0);
};

test('an admin writes a survey and edits its questions on its page, which a member only reads', async ({
  page,
  newMember,
}) => {
  const teammate = await newMember(['frontline.channel.view']);
  const channel = await openChannelPipelines(page, teammate.fullName);
  const title = `After the call ${unique()}`;
  const pipeline = await createPipeline(page);

  await newSurvey(page, channel, title);

  // The list's title opens the survey's page, at its questions, beside the survey as a voter reads it.
  await page
    .getByRole('region', { name: 'Active' })
    .getByRole('link', { name: title, exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`${SURVEYS}/[^/?]+$`));

  const first = page.getByRole('region', { name: 'How did we do?', exact: true });
  const added = page.getByRole('region', { name: 'Would you call again?', exact: true });
  const preview = page.getByRole('region', { name: 'Preview' });

  await page.getByRole('button', { name: 'Add question' }).click();
  await page
    .getByRole('region', { name: 'New question', exact: true })
    .getByRole('textbox', { name: 'Question', exact: true })
    .fill('Would you call again?');
  await page.keyboard.press('Enter');
  await expect(preview.getByText('Would you call again?')).toBeVisible();

  // Three voters picking Great open a ticket in the channel's pipeline, at its first status.
  await first.getByRole('button', { name: 'Open a ticket from Great' }).click();
  await expect(page.getByRole('combobox', { name: 'Pipeline' })).toHaveText(pipeline);
  await page.getByRole('spinbutton', { name: 'Voters' }).fill('3');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(first.getByRole('button', { name: 'Ticket for Great at 3 voters' })).toBeVisible();

  // The keyboard moves the new question above the first.
  await moveByKeys(
    added.getByRole('button', { name: 'Move Would you call again?', exact: true }),
    'ArrowUp',
    'Would you call again?',
    'How did we do?',
  );
  await expect(page.getByRole('textbox', { name: 'Question', exact: true }).first()).toHaveValue(
    'Would you call again?',
  );

  await page.getByRole('button', { name: 'Tablet', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Tablet', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(preview.getByRole('radio', { name: 'Great' })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Survey' }).getByRole('link', { name: /^Questions/ }),
  ).toContainText('2');

  // One Activity entry each for the added question, its wording, the ticket rule and the move.
  await page
    .getByRole('navigation', { name: 'Survey' })
    .getByRole('link', { name: 'Activity' })
    .click();
  await expect(page.getByText(`Created ${title}`)).toBeVisible();
  await expect(page.getByText('Changed questions')).toHaveCount(4);

  // The filter bar narrows by question, and the filter lives in the address.
  await page.goto(SURVEYS);
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('option', { name: 'Question', exact: true }).click();
  await page.getByRole('textbox', { name: 'Value' }).fill('call again');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/subject\.question/);
  await page.reload();
  await expect(page.getByRole('link', { name: title, exact: true })).toBeVisible();

  // A channel member opens the survey and its sections, but can't change it.
  await teammate.page.goto(SURVEYS);
  await expect(teammate.page.getByRole('button', { name: 'Create survey' })).toBeHidden();
  await teammate.page.getByRole('button', { name: `Actions for ${title}` }).click();
  await expect(teammate.page.getByRole('option', { name: 'Results' })).toBeVisible();
  await expect(teammate.page.getByRole('option', { name: 'Delete' })).toBeHidden();
  await teammate.page.keyboard.press('Escape');
  await teammate.page.getByRole('link', { name: title, exact: true }).click();
  await expect(
    teammate.page.getByRole('region', { name: 'How did we do?', exact: true }),
  ).toBeVisible();
  await expect(teammate.page.getByRole('button', { name: 'Add question' })).toBeHidden();
  await expect(teammate.page.getByRole('button', { name: 'Survey actions' })).toBeHidden();
});

test('an admin archives, reactivates and deletes surveys', async ({ page }) => {
  const channel = await openChannelPipelines(page);
  const title = `Poll ${unique()}`;
  const panel = recordPanel(page);

  // An option typed into a new survey stays when the member leaves, until Cancel throws it away.
  await page.goto(SURVEYS);
  await page.getByRole('button', { name: 'Create survey' }).first().click();
  await panel.getByPlaceholder('Type an option and press Enter').fill('Maybe');
  await page.keyboard.press('Enter');
  await page.goto(SURVEYS);
  await page.getByRole('button', { name: 'Create survey' }).first().click();
  await expect(panel.getByText('Maybe', { exact: true })).toBeVisible();

  // One option is refused in plain words, and the refusal goes once another is added.
  await pick(page, panel.getByRole('combobox', { name: 'Channel' }), channel);
  await panel.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
  await panel.getByRole('textbox', { name: 'Question', exact: true }).fill('Coming?');
  await panel.getByRole('button', { name: 'Create survey' }).click();
  await expect(panel.getByRole('alert')).toHaveText('A question needs at least 2 options');
  await panel.getByPlaceholder('Type an option and press Enter').fill('No');
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('alert')).toBeHidden();
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();

  await newSurvey(page, channel, title);
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await page.getByRole('option', { name: 'Archive' }).click();
  await expect(
    page.getByRole('region', { name: 'Archived' }).getByRole('link', { name: title, exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await page.getByRole('option', { name: 'Activate' }).click();
  await expect(
    page.getByRole('region', { name: 'Active' }).getByRole('link', { name: title, exact: true }),
  ).toBeVisible();

  // Narrowed to its channel, the table's bar deletes it.
  const picked = page.getByRole('checkbox', { name: `Select ${title}`, exact: true });
  await picked.click();
  await expect(page.getByText('1 selected')).toBeVisible();
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('option', { name: 'Channel', exact: true }).click();
  await page.getByRole('option', { name: channel, exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(picked).not.toBeChecked();
  await page.getByRole('button', { name: 'Display' }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('checkbox', { name: 'Select all rows' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Delete this survey and its votes?');
  await confirmDelete(page);
  await expect(page.getByText('No results found')).toBeVisible();
  await page.getByRole('button', { name: 'Display' }).click();
  await page.getByRole('button', { name: 'List', exact: true }).click();
});

test('a member sends a survey into a messenger conversation and the visitor votes in the widget', async ({
  page,
  plugin,
  api,
  request,
}) => {
  // The survey and the messenger come from the API: other specs drive their screens.
  const rpc = await pluginApi(api, request);
  const { id: channelId } = await rpc('channels/create', { name: `Support ${unique()}` }, Id);
  const title = `Rate us ${unique()}`;
  const hello = `Hello ${unique()}`;
  const options = [{ text: 'Great' }, { text: 'Fine' }, { text: 'Poor' }];

  await rpc(
    'surveys/create',
    { channelId, title, steps: [{ question: 'How did we do?', options }] },
    Id,
  );

  await using site = await openMessenger(
    page.context(),
    plugin,
    await messengerIn(rpc, {}, channelId),
  );

  const widget = site.panel;

  await widget.getByRole('button', { name: 'Send us a message' }).click();
  await widget.getByRole('textbox', { name: 'Message' }).fill(hello);
  await widget.getByRole('button', { name: 'Send' }).click();
  await expect(widget).toContainText(hello);

  await page.goto(INBOX);
  await page
    .getByRole('list', { name: 'Conversations' })
    .getByRole('button', { name: new RegExp(hello) })
    .click();
  await page.getByRole('button', { name: 'Send survey' }).click();
  await page.getByRole('menuitem', { name: title }).click();

  const thread = page.getByRole('list', { name: 'Messages' });

  // A survey's card in the thread.
  await expectAccessible(page, thread.getByRole('link', { name: `${title} 0 votes` }));

  // The widget shows the ballot; the visitor votes, then changes the vote.
  const ballot = widget.getByRole('form', { name: title });

  await ballot.getByRole('radio', { name: 'Great' }).check();
  await ballot.getByRole('button', { name: 'Vote' }).click();
  await expect(ballot.getByRole('status')).toContainText('your vote is in');
  await expectAccessible(site.shop, ballot);
  await ballot.getByRole('radio', { name: 'Fine' }).check();
  await ballot.getByRole('button', { name: 'Change vote' }).click();
  await expect(ballot.getByRole('status')).toBeVisible();

  // One visitor, one vote, however often they change it; the card opens the survey's results.
  await page.reload();
  await thread.getByRole('link', { name: `${title} 1 vote` }).click();
  await expect(page).toHaveURL(new RegExp(`${SURVEYS}/[^/?]+/results$`));
  await expect(
    page.getByRole('navigation', { name: 'Survey' }).getByRole('link', { name: /^Results/ }),
  ).toContainText('1');
});

test('a member without frontline permissions is refused the surveys', async ({ newMember }) => {
  const { page } = await newMember(['team.view']);

  await page.goto(SURVEYS);
  await expect(page.getByText('You need the frontline.channel.view permission')).toBeVisible();
});

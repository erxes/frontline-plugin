import type { Page } from '@playwright/test';
import {
  confirmDelete,
  expect,
  expectPage,
  knowledgeBase,
  pick,
  pluginApi,
  recordPath,
  recordPanel,
  test,
  unique,
} from './fixtures.ts';
import { pdf } from './pdf.ts';

const KB = '/frontline/knowledgebase';

/** Drafts a topic in core's side panel and creates it; returns its page, open at its articles. */
const newTopic = async (page: Page, title: string) => {
  const panel = recordPanel(page);

  await page.goto(recordPath(KB, 'frontline:kb-topic'));
  await panel.getByRole('textbox', { name: 'Title', exact: true }).fill(title);

  await panel.getByRole('button', { name: 'Create topic' }).click();

  // The topic opens on its own page, at its articles; its card on the topics leads there too.
  await expectPage(page, 'Articles');
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Knowledge base' })
    .click();
  await expectPage(page, 'Knowledge base');
  await page.getByRole('link', { name: title, exact: true }).click();
  await expectPage(page, 'Articles');

  return page.url();
};

/** Creates a category from the categories page's New button, or under `parent` from its row. */
const newCategory = async (page: Page, title: string, parent?: string) => {
  const panel = recordPanel(page);

  if (parent) {
    await page.getByRole('button', { name: `Actions for ${parent}` }).click();
    await page.getByRole('option', { name: 'New subcategory' }).click();
  } else {
    await page.getByRole('button', { name: 'New category' }).first().click();
  }

  await panel.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
  await panel.getByRole('button', { name: 'Create category' }).click();
  await expect(panel.getByRole('button', { name: `Title ${title}`, exact: true })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(title) })).toBeVisible();
};

/** Opens the open topic's New article page. */
const startArticle = async (page: Page) => {
  await page.getByRole('button', { name: 'New article' }).first().click();
  await expectPage(page, 'New article');
};

/** Saves a draft article in the open topic's first category; it opens on its own page. */
const newArticle = async (page: Page, title: string) => {
  await startArticle(page);
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/\/knowledgebase\/article\/[^/?]+$/);
  await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(title);
};

test('a manager files articles under categories', async ({ page }) => {
  const articles = await newTopic(page, `Help ${unique()}`);
  const categories = `${articles}/categories`;
  const tree = page.getByRole('navigation', { name: 'Topic' });
  const categoriesLink = tree.getByRole('link', { name: /^Categories/ });

  await categoriesLink.click();
  await expectPage(page, 'Categories');
  await newCategory(page, 'Billing');
  await newCategory(page, 'Cards', 'Billing');
  await newCategory(page, 'Statements', 'Cards');

  await tree.getByRole('link', { name: /^Articles/ }).click();
  await expectPage(page, 'Articles');
  await tree.getByRole('link', { name: /^Statements/ }).press('Enter');
  await expect(page.getByRole('button', { name: 'Category: Statements' })).toBeVisible();
  await tree.getByRole('link', { name: /^Billing/ }).click();
  await expect(page.getByRole('button', { name: 'Category: Billing' })).toBeVisible();
  await newArticle(page, 'Refunds');

  // The article opened on its own page when it was saved; it is edited there, each part saved as
  // it is left.
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Card refunds');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('heading', { name: 'Card refunds', level: 1 })).toBeVisible();
  await page.getByRole('combobox', { name: /^Status / }).click();
  await page.getByRole('option', { name: 'Published' }).click();
  await expect(page.getByRole('combobox', { name: /^Status / })).toContainText('Published');
  await page.goto(articles);

  const published = page.getByRole('region', { name: 'Published' });

  await expect(published.getByRole('link', { name: 'Card refunds', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Draft' })).toBeHidden();

  // A category's articles are the ones in it and under it: Cards has none, Billing has Refunds.
  await categoriesLink.click();
  await expectPage(page, 'Categories');
  await page.getByRole('button', { name: 'Actions for Cards' }).click();
  await page.getByRole('option', { name: 'View articles' }).click();
  await expect(page.getByRole('button', { name: 'Category: Cards' })).toBeVisible();
  await expect(page.getByText('No results found')).toBeVisible();
  // A new article goes in the category the list shows.
  await startArticle(page);
  await expect(page.getByRole('combobox', { name: 'Category', exact: true })).toContainText(
    'Cards',
  );
  await page.goto(categories);
  await page.getByRole('button', { name: 'Actions for Billing' }).click();
  await page.getByRole('option', { name: 'View articles' }).click();
  await expect(published.getByRole('link', { name: 'Card refunds', exact: true })).toBeVisible();
});

test('a reader can open a published article but cannot edit or create one', async ({
  api,
  request,
  newMember,
}) => {
  const topic = await knowledgeBase(await pluginApi(api, request), `Help ${unique()}`);
  const { page } = await newMember(['frontline.knowledgebase.view']);
  const article = page.getByRole('link', { name: 'Refunds', exact: true });

  await page.goto(`${KB}/${topic}`);
  await expect(article).toBeVisible();
  await expect(page.getByRole('button', { name: 'New article' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Actions for Refunds' })).toBeHidden();
  await article.click();
  await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toBeDisabled();
  await page.goto(`${KB}/${topic}/articles/new`);
  await expect(page.getByText("You can't write articles here")).toBeVisible();
});

test('a manager writes a whole article on one page, in a category made there', async ({ page }) => {
  const articles = await newTopic(page, `Guides ${unique()}`);
  const panel = recordPanel(page);
  const title = page.getByRole('textbox', { name: 'Title', exact: true });
  const body = page.getByRole('textbox', { name: 'Article', exact: true });
  const leave = page.getByRole('alertdialog');

  await startArticle(page);

  // With no category, Publish asks for one.
  await title.fill('Refunds');
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText('Add a category to this topic')).toBeVisible();
  await page.getByRole('button', { name: 'New category' }).click();
  await panel.getByRole('textbox', { name: 'Title', exact: true }).fill('Billing');
  await panel.getByRole('button', { name: 'Create category' }).click();
  await expect(page.getByRole('combobox', { name: 'Category', exact: true })).toContainText(
    'Billing',
  );

  // Enter in the title goes on to the body.
  await page.goto(`${articles}/articles/new`);
  await expect(title).toHaveValue('Refunds');
  await expect(body).toBeVisible();
  await title.press('Enter');
  await expect(body).toBeFocused();
  await page.keyboard.type('Write to us within 30 days.');

  // What is written outlives a reload, and Cancel asks before throwing it away.
  await page.reload();
  await expect(body).toContainText('Write to us within 30 days.');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(leave).toContainText('Throw away what you wrote?');
  await leave.getByRole('button', { name: 'Cancel' }).click();
  await expect(title).toHaveValue('Refunds');

  await page.getByRole('combobox', { name: 'Who can read it' }).click();
  await page.getByRole('option', { name: 'Team only' }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText('Article published')).toBeVisible();
  await expect(page).toHaveURL(/\/knowledgebase\/article\/[^/?]+$/);
  await expect(page.getByText('Write to us within 30 days.')).toBeVisible();
  await expect(page.getByRole('combobox', { name: /^Status / })).toContainText('Published');
  await expect(page.getByRole('switch', { name: 'Private' })).toBeChecked();

  // The next article starts empty, and Cancel leaves it at once.
  await page.goto(articles);
  await startArticle(page);
  await expect(title).toHaveValue('');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expectPage(page, 'Articles');
});

test('a file fills a new article in, and says why when it has no text', async ({ page }) => {
  const articles = await newTopic(page, `Files ${unique()}`);
  const title = page.getByRole('textbox', { name: 'Title', exact: true });
  const body = page.getByRole('textbox', { name: 'Article', exact: true });
  const file = page.locator('input[type="file"][accept=".pdf,.docx,.xlsx"]');

  await page.goto(`${articles}/categories`);
  await newCategory(page, 'General');
  await page.goto(articles);
  await startArticle(page);
  await expect(body).toBeVisible();

  await file.setInputFiles(pdf('Scan.pdf'));
  await expect(page.getByRole('alert').filter({ hasText: 'Scan.pdf' })).toContainText(
    'its pages are probably scanned',
  );
  await page.getByRole('button', { name: 'Remove Scan.pdf' }).click();
  await expect(title).toHaveValue('');

  await file.setInputFiles(pdf('Refund policy.pdf', 'Money back in 5 days.'));
  await expect(title).toHaveValue('Refund policy');
  await expect(body).toContainText('Money back in 5 days.');

  // The next file goes after what is written, under the same title.
  await file.setInputFiles(pdf('Cards.pdf', 'Cards take 10 days.'));
  await expect(body).toContainText(/Money back in 5 days\..*Cards take 10 days\./s);
  await expect(title).toHaveValue('Refund policy');

  // The files stay with the article.
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page).toHaveURL(/\/knowledgebase\/article\/[^/?]+$/);
  await expect(page.getByText('Money back in 5 days.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Refund policy.pdf' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Cards.pdf' })).toBeVisible();
});

test('a manager duplicates and deletes an article, then sets up and deletes its topic', async ({
  page,
}) => {
  const topic = `Guides ${unique()}`;
  const articles = await newTopic(page, topic);

  await page.goto(`${articles}/categories`);
  await newCategory(page, 'General');
  await page.goto(articles);
  await newArticle(page, 'Refunds');
  await page.goto(articles);

  // The row's status icon changes it in place, as on Operation's task rows.
  await pick(page, page.getByRole('button', { name: 'Status of Refunds' }), 'Published');
  await expect(page.getByRole('button', { name: 'Status of Refunds: Published' })).toBeVisible();

  await page.getByRole('button', { name: 'Actions for Refunds' }).click();
  await page.getByRole('option', { name: 'Duplicate' }).click();
  await expect(page.getByRole('link', { name: 'Refunds (copy)', exact: true })).toBeVisible();
  // Picking an action closes its menu.
  await expect(page.getByRole('option', { name: 'Duplicate' })).toBeHidden();

  await page.getByRole('button', { name: 'Actions for Refunds (copy)' }).click();
  await page.getByRole('option', { name: 'Delete' }).click();
  await confirmDelete(page);
  await expect(page.getByRole('link', { name: 'Refunds (copy)', exact: true })).toBeHidden();
  await expect(page.getByRole('link', { name: 'Refunds', exact: true })).toBeVisible();

  // Its settings are the topic page's last section.
  await page
    .getByRole('navigation', { name: 'Topic' })
    .getByRole('link', { name: 'Settings' })
    .click();
  await page.getByRole('combobox', { name: 'Language' }).click();
  await page.getByRole('option', { name: 'English' }).click();

  // With a change pending, a link away asks first; Cancel keeps the page and its change.
  const settingsUrl = page.url();
  const leave = page.getByRole('alertdialog');

  await page.getByRole('link', { name: /^Tickets( \d+ unread)?$/ }).click();
  await expect(leave).toContainText('Discard your unsaved changes?');
  await leave.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(settingsUrl);

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Topic saved')).toBeVisible();

  // Saved, the page leaves without asking.
  await page.getByRole('link', { name: /^Tickets( \d+ unread)?$/ }).click();
  await expect(page).toHaveURL(/\/frontline\/tickets/);
  await page.goto(settingsUrl);

  await page.getByRole('button', { name: 'Delete topic' }).click();
  await confirmDelete(page);
  await expect(page.getByText('Topic deleted')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${KB}$`));
  await expect(page.getByRole('link', { name: topic, exact: true })).toBeHidden();
});

test('a member without the knowledge base permission is refused', async ({ newMember }) => {
  const { page } = await newMember(['team.view']);

  await page.goto('/frontline/knowledgebase');
  await expect(
    page.getByText('You need the frontline.knowledgebase.view permission'),
  ).toBeVisible();
});

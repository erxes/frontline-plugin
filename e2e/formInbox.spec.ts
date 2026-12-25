import { z } from 'zod';
import { expect, expectAccessible, filterBy, Id, pluginApi, test, unique } from './fixtures.ts';
import { answer, formApiOf } from './formVisitor.ts';

test('a submission shows in its channel’s inbox as a Form conversation that takes notes only', async ({
  page,
  api,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const channel = await rpc('channels/create', { name: `Leads ${unique()}` }, Id);
  const name = `Contact ${unique()}`;

  const form = await rpc('forms/create', { channelId: channel.id, name, title: 'Talk to us' }, Id);

  const { url } = await rpc('forms/embed', { id: form.id }, z.object({ url: z.string() }));

  const email = await rpc(
    'forms/fields/add',
    { formId: form.id, type: 'core:customer:email', label: 'Email' },
    Id,
  );

  const topic = await rpc(
    'forms/fields/add',
    { formId: form.id, type: 'text', label: 'Topic' },
    Id,
  );

  const address = `lead-${unique()}@example.com`;

  expect(await answer(request, formApiOf(url), { [email.id]: address, [topic.id]: 'Refund' })).toBe(
    201,
  );
  // A submission without customer identity fields still lands in the inbox as a Form conversation.
  expect(await answer(request, formApiOf(url), { [topic.id]: 'Anonymous note' })).toBe(201);

  // The channel's inbox lists both by the form's name, through the channel's Forms integration,
  // and the kind filter finds them.
  await page.goto(`/frontline/channels/${channel.id}/inbox`);
  await filterBy(page, 'Integration kind', 'Form');
  await expect(page).toHaveURL(/subject\.kind/);

  const conversations = page.getByRole('list', { name: 'Conversations' });
  const row = conversations.getByRole('button', { name: new RegExp(address) });

  await expect(conversations.getByRole('listitem')).toHaveCount(2);
  await expect(row).toContainText('Forms');
  await row.click();

  // The thread shows the form's title and each question with its answer.
  const thread = page.getByRole('list', { name: 'Messages' });
  const card = thread.getByRole('region', { name: 'Talk to us' });

  await expect(card.getByRole('definition')).toHaveText([address, 'Refund']);
  await expect(card.getByRole('term')).toHaveText(['Email', 'Topic']);
  await expectAccessible(page, card);

  // The visitor left no thread to answer in: the composer offers only an internal note.
  await expect(page.getByRole('tab', { name: 'Reply' })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Internal note' }).fill('Called them back.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(thread.getByRole('article', { name: 'Internal note' })).toContainText(
    'Called them back.',
  );

  // Resolving takes a submission out of the Form row. Once all are, the empty list offers them,
  // which is where submissions copied from before, all resolved, are found.
  const listed = await rpc(
    'conversations/list',
    { channelId: channel.id },
    z.object({ conversations: z.array(Id) }),
  );

  await rpc(
    'conversations/setStatus',
    { ids: listed.conversations.map(({ id }) => id), status: 'resolved' },
    z.array(Id),
  );
  await page.goto(`/frontline/channels/${channel.id}/inbox`);
  await expect(page.getByText('All resolved')).toBeVisible();

  const formRow = page.getByRole('list', { name: 'Channels' }).getByRole('link', { name: 'Form' });

  await formRow.click();
  await expect(formRow).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('All resolved')).toBeVisible();
  await expect(conversations.getByRole('listitem')).toHaveCount(0);
  await expectAccessible(page, page.getByText('All resolved'));
  await page.getByRole('button', { name: 'Show resolved' }).click();
  await expect(conversations.getByRole('listitem')).toHaveCount(2);
  await expect(row).toContainText('Forms');
});

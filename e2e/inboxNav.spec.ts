import {
  expect,
  expectPage,
  Id,
  INBOX,
  messengerIn,
  pluginApi,
  test,
  unique,
  visitorOf,
} from './fixtures.ts';

// A daily agent: the inbox, their channels, and core's team list to assign from.
const MEMBER = [
  'frontline.inbox.view',
  'frontline.inbox.view_all',
  'frontline.channel.view',
  'team.view',
];

test('the sidebar’s queues and channels filter the inbox and count what waits unread, live', async ({
  api,
  plugin,
  request,
  newMember,
}) => {
  const teammate = await newMember(MEMBER);
  const rpc = await pluginApi(api, request);
  const channel = `Support ${unique()}`;
  const { id } = await rpc('channels/create', { name: channel, memberIds: [teammate.id] }, Id);
  const visitor = await visitorOf(request, plugin, await messengerIn(rpc, {}, id));
  const refund = `Refund for ${unique()}`;
  const refundId = await visitor.write(refund);

  const member = teammate.page;

  await member.goto(INBOX);
  await expectPage(member, 'Inbox');

  const queues = member.getByRole('list', { name: 'Work queue' });
  const conversations = member.getByRole('list', { name: 'Conversations' });
  const row = conversations.getByRole('button', { name: new RegExp(refund) });

  const channels = member.getByRole('list', { name: 'Channels' });

  const channelInbox = channels.getByRole('link', {
    name: new RegExp(`^${channel}( \\d+ unread)?$`),
  });

  await expect(channelInbox.getByLabel('1 unread')).toBeVisible();

  // Another conversation in the channel raises its count without a reload.
  const parcelId = await visitor.write(`Where is my parcel ${unique()}`);
  await expect(channelInbox.getByLabel('2 unread')).toBeVisible();

  // Keyboard activation opens the team and reveals its sources.
  await channelInbox.press('Enter');
  await expect(member).toHaveURL(/\/frontline\/channels\/[^/]+\/inbox$/);
  await expect(member.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(channel);
  await expect(conversations.getByRole('listitem')).toHaveCount(2);
  await expect(channelInbox).toHaveAttribute('data-active', 'true');

  // Previewing the newest thread leaves both messages unread until the member engages.
  const pane = member.getByRole('region', { name: 'Conversation', exact: true });
  await expect(pane).toContainText('Where is my parcel');
  await expect(conversations.locator('[aria-current="true"]')).toContainText('Where is my parcel');
  await expect(channelInbox.getByLabel('2 unread')).toBeVisible();
  await member.keyboard.press('Escape');
  await expect(pane).toBeHidden();

  // The work queues come first, above the channels, as the old sidebar had them.
  const [queuesBox, channelsBox] = await Promise.all([
    queues.boundingBox(),
    channels.boundingBox(),
  ]);

  expect(queuesBox?.y ?? Infinity).toBeLessThan(channelsBox?.y ?? 0);

  // Under its inbox, a row per kind of integration in the channel filters its inbox to that
  // kind; a second click clears it.
  const messenger = channels.getByRole('link', { name: /^Messenger/ });

  await expect(messenger.getByLabel('2 unread')).toBeVisible();
  await messenger.click();
  await expect(member).toHaveURL(/\/frontline\/channels\/[^/]+\/inbox\?.*kind/);
  await expect(conversations.getByRole('listitem')).toHaveCount(2);
  await expect(messenger).toHaveAttribute('data-active', 'true');
  await expect(channelInbox).not.toHaveAttribute('data-active', 'true');
  await messenger.click();
  await expect(member).toHaveURL(/\/frontline\/channels\/[^/]+\/inbox$/);

  // A new conversation waits in Unassigned and Awaiting response.
  await queues.getByRole('link', { name: /^Unassigned/ }).click();
  await expect(row).toBeVisible();
  await queues.getByRole('link', { name: /^Awaiting response/ }).click();
  await expect(row).toBeVisible();

  // Opening it reads it. Mentions filters by the member's mentions; a second click clears it.
  await row.click();
  await expect(channelInbox.getByLabel('1 unread')).toBeVisible();
  const mentions = queues.getByRole('link', { name: /^Mentions/ });
  await mentions.click();
  await expect(member).toHaveURL(/mentionedUserIds/);
  await expect(mentions).toHaveAttribute('aria-current', 'page');
  await mentions.click();
  await expect(member).toHaveURL(new RegExp(`${INBOX}$`));

  // Once assigned to the member, it shows under Assigned to me.
  await channelInbox.click();
  await row.click();
  await member.getByRole('button', { name: 'Assign', exact: true }).click();
  await member.getByRole('option', { name: teammate.fullName }).click();
  await queues.getByRole('link', { name: /^Assigned to me/ }).click();
  await expect(member).toHaveURL(/assigneeId/);
  await expect(row).toContainText(`Assigned to ${teammate.fullName}`);

  // A message into the open conversation is read as it arrives.
  await row.click();

  const followUp = `Any news ${unique()}`;
  const updated = conversations.getByRole('button', { name: new RegExp(followUp) });

  await visitor.write(followUp, refundId);
  await expect(updated).toBeVisible();
  await expect(updated).not.toContainText('Unread');

  // A link straight to a conversation reads it too, and the channel has nothing left unread.
  await member.goto(`${INBOX}?conversationId=${parcelId}`);
  await expect(pane).toContainText('Where is my parcel');
  await expect(channelInbox.getByLabel(/unread/)).toBeHidden();
});

test('Channels lists the member’s own inbox first; quiet channels fold, a filter finds any, and a folded group stays folded', async ({
  plugin,
  request,
  api,
  newMember,
}) => {
  const teammate = await newMember(MEMBER);
  const rpc = await pluginApi(api, request);

  // Nine team channels: more than the sidebar lists before it folds, so the filter shows.
  // They come from the API, since other specs walk the channel and messenger forms.
  const channelOf = async () => {
    const name = `Support ${unique()}`;
    const { id } = await rpc('channels/create', { name, memberIds: [teammate.id] }, Id);

    return { id, name };
  };

  const [{ id: busyId, name: busy }, quiet] = await Promise.all([
    channelOf(),
    Promise.all(Array.from({ length: 8 }, async () => (await channelOf()).name)),
  ]);

  const key = await messengerIn(rpc, { welcome: 'Hi' }, busyId);

  await (await visitorOf(request, plugin, key)).write(`Hello ${unique()}`);

  const member = teammate.page;
  const first = quiet.at(0) ?? '';
  const last = quiet.at(-1) ?? '';

  const menu = member.getByRole('button', { name: 'Channel actions' });

  // The Channels menu makes the member's personal inbox, then opens its settings.
  await member.goto(INBOX);
  await menu.click();
  await member.getByRole('menuitem', { name: 'Create my inbox' }).click();
  await expect(member).toHaveURL(/\/frontline\/settings\/channels\/[^/]+$/);
  await member.goto(INBOX);
  await menu.click();
  await expect(member.getByRole('menuitem', { name: 'Create my inbox' })).toBeHidden();
  await member.keyboard.press('Escape');

  const team = member.getByRole('list', { name: 'Channels' });

  const link = (name: string) =>
    team.getByRole('link', { name: new RegExp(`^${name}( \\d+ unread)?$`) });

  const personal = member.getByRole('link', { name: 'My inbox', exact: true });
  await expect(personal).toBeVisible();
  expect((await personal.boundingBox())?.y ?? Infinity).toBeLessThan(
    (await team.boundingBox())?.y ?? 0,
  );
  await expect(link(busy).getByLabel('1 unread')).toBeVisible();
  await expect(link(first)).toBeHidden();

  // The quiet channels fold behind one row, and come back.
  await team.getByRole('button', { name: '8 quiet channels' }).click();
  await expect(link(first)).toBeVisible();
  await expect(link(last)).toBeVisible();
  await team.getByRole('button', { name: 'Show fewer channels' }).click();
  await expect(link(last)).toBeHidden();

  // The filter searches every channel, folded or not.
  const filter = team.getByRole('searchbox', { name: 'Filter channels' });

  await filter.fill(last);
  await expect(link(last)).toBeVisible();
  await expect(link(busy)).toBeHidden();
  await filter.fill(`nothing ${unique()}`);
  await expect(team.getByText('No channel matches')).toBeVisible();
  await filter.fill('');

  // A folded group stays folded after a reload.
  await member.getByRole('button', { name: 'Channels', exact: true }).click();
  await expect(team).toBeHidden();
  await member.reload();
  await expect(member.getByRole('list', { name: 'Work queue' })).toBeVisible();
  await expect(team).toBeHidden();
  await member.getByRole('button', { name: 'Channels', exact: true }).click();
  await expect(link(busy)).toBeVisible();

  // Its menu opens the list of channels to manage them.
  await menu.click();
  await member.getByRole('menuitem', { name: 'Manage channels' }).click();
  await expect(member).toHaveURL(/\/frontline\/settings\/channels$/);
});

test('a restricted member can follow a shared link and switch teams before counts arrive', async ({
  api,
  plugin,
  request,
  newMember,
}) => {
  const { page, id } = await newMember(['frontline.inbox.view']);
  const rpc = await pluginApi(api, request);
  const a = { name: `A ${unique()}`, memberIds: [id] };
  const b = { name: `B ${unique()}`, memberIds: [id] };
  const hidden = `Private ${unique()}`;
  const sales = await rpc('channels/create', a, Id);
  const support = await rpc('channels/create', b, Id);
  await rpc('channels/create', { name: hidden }, Id);
  const key = await messengerIn(rpc, {}, support.id);
  const message = `Which team? ${unique()}`;
  const conversationId = await (await visitorOf(request, plugin, key)).write(message);

  // Hold counts through navigation and then fail them. Neither outcome may hide a link.
  const gate = Promise.withResolvers<void>();
  await page.route('**/rpc/conversations/counts*', async (route) => {
    await gate.promise;
    await route.fulfill({ status: 503 });
  });
  await page.goto(`${INBOX}?conversationId=${conversationId}`);
  const channels = page.getByRole('list', { name: 'Channels' });
  const first = channels.getByRole('link', { name: a.name, exact: true });
  const second = channels.getByRole('link', { name: b.name, exact: true });
  const thread = page.getByRole('region', { name: 'Conversation' });

  await expect(page).toHaveURL(
    new RegExp(`/channels/${support.id}/inbox\\?conversationId=${conversationId}`),
  );
  await expect(thread).toContainText(message);
  await expect(channels).not.toContainText(hidden);
  await expect(page.getByRole('link', { name: 'Team inbox' })).toBeHidden();
  await expect(second).toContainText('…');
  const messenger = channels.getByRole('link', { name: 'Messenger' });
  await messenger.press('Enter');
  await expect(messenger).toHaveAttribute('aria-current', 'page');
  // With nothing open in the new channel, the list takes the pane's width.
  await expect(thread).toBeHidden();
  await page
    .getByRole('list', { name: 'Conversations' })
    .getByRole('button', { name: /Which team/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`conversationId=${conversationId}`));
  await expect(thread).toContainText(message);
  await first.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/channels/${sales.id}/inbox$`));
  await expect(first).toHaveAttribute('aria-current', 'page');
  await expect(second).toHaveAttribute('href', /kind/);
  gate.resolve();
  await second.press('Enter');
  await expect(page).toHaveURL(/kind/);
  await expect(thread).toContainText(message);
  await page
    .getByRole('list', { name: 'Channel queue' })
    .getByRole('link', { name: 'Participated' })
    .press('Enter');
  await expect(page).toHaveURL(new RegExp(`/channels/${support.id}/inbox.*participantIds`));
  await expect(second).toHaveAttribute('href', /participantIds/);
  await second.press('Enter');
  await expect(page).toHaveURL(/participantIds/);
  await page.goto(INBOX);
  await expect(page).toHaveURL(new RegExp(`/channels/${support.id}/inbox.*participantIds`));
});

test('a member without the inbox permission gets neither the Inbox link nor its groups', async ({
  newMember,
}) => {
  const { page } = await newMember(['frontline.channel.view']);

  await page.goto('/frontline/tickets');

  const sidebar = page.getByRole('complementary').first();

  await expect(sidebar.getByRole('link', { name: 'Tickets', exact: true })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: 'Inbox', exact: true })).toBeHidden();
  await expect(page.getByRole('list', { name: 'Work queue' })).toBeHidden();
  await expect(page.getByRole('list', { name: 'Channels' })).toBeHidden();
});

test('a channel’s empty inbox offers a messenger only until the channel has one', async ({
  page,
  api,
  request,
}) => {
  const rpc = await pluginApi(api, request);
  const { id } = await rpc('channels/create', { name: `Quiet ${unique()}` }, Id);
  const inbox = `/frontline/channels/${id}/inbox`;
  const empty = page.getByText('No conversations yet');
  const add = page.getByRole('button', { name: 'Add messenger' });

  await page.goto(inbox);
  await expect(empty).toBeVisible();
  await expect(add).toBeVisible();

  await messengerIn(rpc, {}, id);

  // The button hangs on the channels and integrations, so the check waits for both to load.
  const loaded = ['/rpc/channels/list', '/rpc/integrations/list'].map((path) =>
    page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(path)),
  );

  await page.goto(inbox);
  await Promise.all(loaded);
  await expect(empty).toBeVisible();
  await expect(add).toBeHidden();
});

import { z } from 'zod';
import {
  addMessenger,
  createChannel,
  expect,
  expectAccessible,
  INBOX,
  recordPanel,
  recordPath,
  test,
} from './fixtures.ts';
import type { Page } from '@playwright/test';
import { cardOf, channelSections } from './channelSettings.ts';

/** A frontline integration's accounts, on its page in core's Settings › Integrations. */
const ACCOUNTS = (key: string) => `/settings/integrations/frontline.${key}?tab=accounts`;

// The stack has no Facebook connection and no real bots, so nothing connects here: the API tests
// feed each provider's recorded payloads through connecting, comments, posts and bots.
test('each provider connects its accounts on its own Integrations page, Facebook through core’s connection', async ({
  page,
}) => {
  const panel = recordPanel(page);

  // Facebook and Instagram has no tile: its old address opens its tab on core's Facebook page.
  // With no Facebook connection there, Add pages leads to that page's own Connect.
  await page.goto(ACCOUNTS('meta'));
  await expect(page).toHaveURL(
    /\/settings\/integrations\/facebook\?tab=frontline\.meta\.accounts$/,
  );
  await page.getByRole('button', { name: 'Add pages', exact: true }).click();

  const toCore = panel.getByRole('link', {
    name: 'Connect Facebook in Settings › Integrations › Facebook',
  });

  await expectAccessible(page, toCore);
  await toCore.click();
  await expect(page).toHaveURL(/\/settings\/integrations\/facebook$/);

  // A Telegram bot connects by its token, which Telegram checks before anything is saved.
  await page.goto(ACCOUNTS('telegram'));
  await page.getByRole('button', { name: 'Connect', exact: true }).click();

  await panel.getByLabel('Bot token').fill('123456:not-a-real-token');
  await panel.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('Telegram refused the token');

  // Frontline's old accounts page and integration links open its channels.
  await page.goto('/frontline/settings/accounts');
  await expect(page).toHaveURL(/\/frontline\/settings\/channels$/);
});

const BOT = 'e2e-discord-bot';

/**
 * Answers the plugin's calls for a Discord bot in `channelId`, which the stack can't connect: one
 * server whose #staff the bot may not see, and a Message Content intent that is off. Resolves to
 * the picks each save sent.
 */
const fakeDiscordBot = async (page: Page, channelId: string) => {
  const saved: string[][] = [];
  const integrationId = 'e2e-discord-integration';
  const serverName = 'Shop server';

  const channels = ['general', 'orders', 'staff'].map((name) => ({
    externalId: name,
    name,
    serverId: 'server',
    serverName,
    categoryName: name === 'staff' ? null : 'Shop',
    missing: name === 'staff' ? ['ViewChannel'] : [],
  }));

  const settings = () => ({
    inChannel: true,
    picks: (saved.at(-1) ?? []).map((name) => ({
      externalId: name,
      name,
      serverName,
      integrationId,
    })),
  });

  const account = {
    id: BOT,
    provider: 'discord',
    externalId: 'bot',
    name: 'Shop bot',
    status: 'healthy',
    error: null,
    config: { applicationId: 'app' },
    checkedAt: null,
    connectionId: null,
  };

  const integration = {
    id: integrationId,
    channelId,
    accountId: BOT,
    kind: 'discord',
    name: 'Shop bot',
    config: { accountId: BOT },
    isActive: true,
    isConnected: true,
    canManage: true,
  };

  const answers: Record<string, () => unknown> = {
    'accounts/list': () => ({ accounts: [account], canManage: true }),
    list: () => [integration],
    'discord/settings': settings,
    'discord/channels': () => ({
      messageContent: false,
      servers: [{ id: 'server', name: serverName }],
      channels,
    }),
    'discord/setChannels': settings,
  };

  for (const [path, answer] of Object.entries(answers))
    await page.route(`**/rpc/integrations/${path}`, async (route) => {
      if (path === 'discord/setChannels') {
        const body: unknown = route.request().postDataJSON();

        saved.push(Picked.parse(body).json.externalIds);
      }

      await route.fulfill({ json: { json: answer() } });
    });

  return saved;
};

const Picked = z.object({ json: z.object({ externalIds: z.array(z.string()) }) });

test("a Discord bot's panel picks the server channels the inbox reads in full, and says what stops it", async ({
  page,
}) => {
  const channel = await createChannel(page);
  const channelId = /channels\/([^/]+)\//.exec(page.url())?.[1] ?? '';
  const saved = await fakeDiscordBot(page, channelId);
  const panel = recordPanel(page);

  await page.goto(recordPath('/frontline/settings/channels', 'frontline:integration-account', BOT));

  const picker = panel.getByRole('button', { name: 'Only messages that mention the bot' });

  await expect(panel.getByText('Shop server')).toBeVisible();
  await expect(panel.getByText(channel, { exact: true })).toBeVisible();
  // Nothing is picked, so the intent that is off stops nothing yet.
  await expect(panel.getByRole('alert')).toHaveCount(0);

  await picker.click();
  await page.getByRole('option', { name: '#general' }).click();
  await page.getByRole('option', { name: '#staff' }).click();
  await page.keyboard.press('Escape');

  await expect.poll(() => saved.at(-1)).toEqual(['general', 'staff']);
  await expect(panel.getByRole('alert')).toContainText([
    'The Message Content intent is off',
    'In #staff the bot is not allowed: View Channels',
  ]);
  await expect(panel.getByRole('link', { name: 'Turn it on in Discord' })).toHaveAttribute(
    'href',
    'https://discord.com/developers/applications/app/bot',
  );
  await expectAccessible(page, panel.getByText('#general'));

  await panel.getByRole('button', { name: 'Clear' }).click();
  await expect.poll(() => saved.at(-1)).toEqual([]);
  await expect(panel.getByRole('alert')).toHaveCount(0);
});

const META_TILE = '/settings/integrations/facebook?tab=frontline.meta.accounts';

test('a member without Frontline’s integration management gets core’s Facebook page without its tab', async ({
  newMember,
}) => {
  const { page } = await newMember(['integrations.manage', 'frontline.integration.view']);

  // The old address finds no integration of theirs, so it opens the catalog.
  await page.goto(ACCOUNTS('meta'));
  await expect(page).toHaveURL(/\/settings\/integrations$/);

  // Core's Facebook page is core's to show; Frontline's tab and Add pages are not there.
  await page.goto(META_TILE);
  await expect(page.getByRole('heading', { name: 'Facebook Pages', level: 1 })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Frontline' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Add pages', exact: true })).toBeHidden();
});

test("a channel's settings list its integrations, and its admins add more there", async ({
  page,
}) => {
  const channel = await createChannel(page);

  await page.goto(INBOX);
  await addMessenger(page, channel);

  await page.goto('/frontline/settings/channels');
  await page.getByRole('link', { name: channel, exact: true }).click();
  await channelSections(page).getByRole('link', { name: 'Integrations' }).click();

  const messenger = page.getByRole('link', { name: /^Settings of Website / });

  await expect(messenger).toBeVisible();
  await expectAccessible(page, messenger);

  // A card per kind: the messenger counts the one the channel has, the rest have none. Telegram
  // opens inside the channel, and its bots connect in core's Integrations.
  const catalog = page.getByRole('list', { name: 'Kinds of integration' });

  await expect(cardOf(page, 'Website messenger')).toContainText('1 in this channel');
  await expect(cardOf(page, 'Telegram')).toContainText('None yet');
  await expectAccessible(page, catalog);
  await cardOf(page, 'Telegram').getByRole('link').click();
  await expect(page).toHaveURL(/\/frontline\/settings\/channels\/[^/]+\/integrations\/telegram$/);
  await page.getByRole('link', { name: 'Connect in Integrations' }).click();
  await expect(page).toHaveURL(/\/settings\/integrations\/frontline\.telegram\?tab=accounts$/);

  // Frontline's settings hold no list of every integration: the old address opens the channels.
  await page.goto('/frontline/settings/integrations');
  await expect(page).toHaveURL(/\/frontline\/settings\/channels$/);
});

test('a member without the integrations permission never reaches their accounts', async ({
  newMember,
}) => {
  const { page } = await newMember(['frontline.channel.view']);

  // Core sends them on to the settings they may open.
  await page.goto(ACCOUNTS('telegram'));
  await expect(page).not.toHaveURL(/frontline\.telegram/);
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeHidden();
});

import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { clientAs } from '#/test/member.ts';
import { fakeProviders, graphApi, serve } from './fakes.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta: connected } = serve();

describe('bots', () => {
  const settings = {
    name: 'Shop bot',
    persistentMenu: [
      { id: 'hours', type: 'postback' as const, title: 'Opening hours' },
      { id: 'site', type: 'link' as const, title: 'Our site', url: 'https://shop.example.com' },
    ],
    iceBreakers: [],
    getStartedText: 'Start',
    greeting: 'Hi {{user_first_name}}',
  };

  it('sets the page’s Messenger profile, changes it and clears it', async () => {
    const calls = fakeProviders(graphApi);
    const { owner, account } = await connected('org-bot-a', 'facebook');

    const bot = await owner.integrations.meta.bots.create({ ...settings, accountId: account.id });

    expect(bot).toMatchObject({
      name: 'Shop bot',
      accountName: 'Shop',
      provider: 'facebook',
      status: 'healthy',
    });

    const payload = (itemId?: string) => JSON.stringify({ botId: bot.id, itemId });
    const profileCalls = calls.filter((call) => call.url.pathname.endsWith('me/messenger_profile'));

    expect(profileCalls.map(({ method, body }) => ({ method, body }))).toEqual([
      {
        method: 'POST',
        body: {
          get_started: { payload: payload() },
          persistent_menu: [
            {
              locale: 'default',
              composer_input_disabled: false,
              call_to_actions: [
                { type: 'postback', title: 'Start', payload: payload() },
                { type: 'postback', title: 'Opening hours', payload: payload('hours') },
                {
                  type: 'web_url',
                  title: 'Our site',
                  url: 'https://shop.example.com',
                  webview_height_ratio: 'full',
                },
              ],
            },
          ],
          greeting: [{ locale: 'default', text: 'Hi {{user_first_name}}' }],
        },
      },
      { method: 'DELETE', body: { fields: ['ice_breakers'] } },
    ]);

    await expect(
      owner.integrations.meta.bots.create({ ...settings, accountId: account.id }),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'This page already has a bot' });

    await expect(
      owner.integrations.meta.bots.update({ ...settings, id: bot.id, greeting: 'refused' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Meta refused: Invalid parameter' });
    // Meta's refusal undid the change.
    expect(await owner.integrations.meta.bots.get({ id: bot.id })).toMatchObject({
      greeting: 'Hi {{user_first_name}}',
    });

    await owner.integrations.meta.bots.update({
      ...settings,
      id: bot.id,
      persistentMenu: [],
      iceBreakers: [{ id: 'q1', question: 'Where are you?' }],
      greeting: null,
    });

    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      body: { fields: ['persistent_menu', 'greeting'] },
    });
    expect((await clientAs('org-bot-b').integrations.meta.bots.list()).bots).toEqual([]);

    await owner.integrations.meta.bots.remove({ id: bot.id });

    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      body: { fields: ['get_started', 'persistent_menu', 'greeting', 'ice_breakers'] },
    });
    expect((await owner.integrations.meta.bots.list()).bots).toEqual([]);
  });

  it('sets an Instagram account’s menu and ice breakers only', async () => {
    const calls = fakeProviders(graphApi);
    const { owner, account } = await connected('org-bot-c', 'instagram');

    await owner.integrations.meta.bots.create({
      ...settings,
      accountId: account.id,
      iceBreakers: [{ id: 'q1', question: 'Do you ship?' }],
    });

    const [profile] = calls.filter((call) => call.url.pathname.endsWith('me/messenger_profile'));

    expect(profile?.url.searchParams.get('platform')).toBe('instagram');
    expect(Object.keys(z.record(z.string(), z.unknown()).parse(profile?.body))).toEqual([
      'persistent_menu',
      'ice_breakers',
    ]);
  });
});

import { z } from 'zod';
import {
  INBOX,
  messengerIn,
  pluginApi,
  visitorOf,
  createChannel,
  expect,
  expectAccessible,
  recordPanel,
  test,
} from './fixtures.ts';
import { cardOf, channelSections } from './channelSettings.ts';

const accounts = '/settings/integrations/frontline.whatsapp?tab=accounts';

test('a channel leads to WhatsApp setup and explains missing app configuration', async ({
  page,
}) => {
  const channel = await createChannel(page);
  await page.goto('/frontline/settings/channels');
  await page.getByRole('link', { name: channel, exact: true }).click();
  await channelSections(page).getByRole('link', { name: 'Integrations' }).click();
  await cardOf(page, 'WhatsApp Business').getByRole('link').click();
  await expect(page).toHaveURL(/\/integrations\/whatsapp$/);
  await page.getByRole('link', { name: 'Connect in Integrations' }).click();
  await expect(page).toHaveURL(accounts);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const panel = recordPanel(page);
  await expect(panel.getByRole('alert')).toContainText('Configure WhatsApp Embedded Signup');
  await expectAccessible(page, panel.getByRole('button', { name: 'Continue with Meta' }));
  await expect(panel.getByRole('button', { name: 'Continue with Meta' })).toBeDisabled();
});

test('a member without manage access cannot open WhatsApp setup', async ({ newMember }) => {
  const { page } = await newMember(['frontline.channel.view', 'frontline.integration.view']);
  await page.goto(accounts);
  await expect(page).not.toHaveURL(/frontline\.whatsapp/);
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeHidden();
});

test('Embedded Signup selects the number, requests a PIN only for pending numbers and discards on cancel', async ({
  page,
}) => {
  const panel = recordPanel(page);
  const runtime = 'https://connect.facebook.net/en_US/bundle/sdk.js/';
  const loading = page.waitForRequest(runtime);
  const bundle = Promise.withResolvers<void>();
  await page.route('**/rpc/integrations/whatsapp/config', (route) =>
    route.fulfill({ json: { json: { appId: '123', configId: '456', graphVersion: 'v25.0' } } }),
  );
  await page.route('https://connect.facebook.net/en_US/sdk.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.FB={init(){},login(){}};
        const script = document.createElement('script');
        script.src = '${runtime}';
        document.head.append(script);`,
    }),
  );
  await page.route(runtime, async (route) => {
    await bundle.promise;
    await route.fulfill({
      contentType: 'application/javascript',
      body: `window.FB={init(){},login(callback,options){
      if(options.response_type!=='code'||options.config_id!=='456') return;
      callback({authResponse:{code:'exchange-code'}});
      window.dispatchEvent(new MessageEvent('message',{origin:'https://www.facebook.com.example.org',data:{
        type:'WA_EMBEDDED_SIGNUP',event:'FINISH',data:{waba_id:'99',phone_number_id:'88'}
      }}));
      window.dispatchEvent(new MessageEvent('message',{origin:'https://www.facebook.com',data:JSON.stringify({
        type:'WA_EMBEDDED_SIGNUP',event:'FINISH',data:{waba_id:'12',phone_number_id:'22'}
      })}));
    }};
    window.fbAsyncInit?.();`,
    });
  });
  await page.route('**/rpc/integrations/whatsapp/finish', async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      json: { code: 'exchange-code', wabaId: '12', phoneNumberId: '22' },
    });
    await route.fulfill({
      json: {
        json: {
          id: 'pending',
          wabaId: '12',
          businessName: 'Acme',
          phones: [
            { id: '21', display_phone_number: '+1 800 1111', status: 'CONNECTED' },
            { id: '22', display_phone_number: '+1 800 2222', status: 'PENDING' },
          ],
        },
      },
    });
  });
  await page.route('**/rpc/integrations/whatsapp/cancel', (route) =>
    route.fulfill({ json: { json: { id: 'pending' } } }),
  );
  await page.goto(accounts);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await loading;
  await expect(panel.getByRole('button', { name: 'Loading Meta signup…' })).toBeDisabled();
  bundle.resolve();
  await panel.getByRole('button', { name: 'Continue with Meta' }).click();
  const pin = panel.getByLabel('Registration PIN');
  await expectAccessible(page, pin);
  await expect(pin).toHaveAttribute('type', 'password');
  await panel.getByLabel('WhatsApp number').click();
  await page.getByRole('option', { name: '+1 800 1111' }).click();
  await expect(pin).toBeHidden();
  const discarded = page.waitForRequest('**/rpc/integrations/whatsapp/cancel');
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect((await discarded).postDataJSON()).toMatchObject({ json: { id: 'pending' } });
});

test('a system user token lists numbers, and a refusal stays on the form', async ({ page }) => {
  const panel = recordPanel(page);
  await page.route('**/rpc/integrations/whatsapp/config', (route) =>
    route.fulfill({ json: { json: { appId: '123', configId: '456', graphVersion: 'v25.0' } } }),
  );
  await page.route('https://connect.facebook.net/en_US/sdk.js', (route) => route.abort());
  await page.goto(accounts);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await panel.getByRole('button', { name: 'Connect with a system user token' }).click();
  await panel.getByLabel('WABA ID').fill('12');
  const token = panel.getByLabel('System user token');
  await expect(token).toHaveAttribute('type', 'password');
  await token.fill('not-a-token');
  await panel.getByRole('button', { name: 'Find numbers' }).click();
  await expect(panel.getByRole('alert')).toContainText('Configure WhatsApp Embedded Signup');
  await expectAccessible(page, token);
});

test('HTTP setup offers the configured HTTPS site before loading Meta', async ({ page }) => {
  const panel = recordPanel(page);
  let loaded = false;
  await page.route('https://connect.facebook.net/en_US/sdk.js', (route) => {
    loaded = true;

    return route.abort();
  });
  await page.route('**/rpc/integrations/whatsapp/config', (route) =>
    route.fulfill({
      json: {
        json: {
          appId: '123',
          configId: '456',
          graphVersion: 'v25.0',
          signupOrigin: 'https://web.e2e.test',
        },
      },
    }),
  );
  await page.goto(accounts);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const link = panel.getByRole('link', { name: 'Open WhatsApp setup over HTTPS' });
  await expect(link).toHaveAttribute('href', 'https://web.e2e.test' + accounts);
  await expectAccessible(page, link);
  expect(loaded).toBe(false);
});

test('a blocked signup window can be reopened in the click and only the new attempt can finish', async ({
  page,
}) => {
  const panel = recordPanel(page);
  await page.route('**/rpc/integrations/whatsapp/config', (route) =>
    route.fulfill({ json: { json: { appId: '123', configId: '456', graphVersion: 'v25.0' } } }),
  );
  await page.route('https://connect.facebook.net/en_US/sdk.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
        let inClick = false, previous;
        document.addEventListener('click', () => { inClick = true }, true);
        document.addEventListener('click', () => { inClick = false });
        window.FB = { init(){}, login(callback) {
          if (!inClick) throw new Error('Popup needs a click');
          if (!previous) { previous = callback; return; }
          previous({authResponse:{code:'old'}});
          window.dispatchEvent(new MessageEvent('message',{origin:'https://www.facebook.com',data:{
            type:'WA_EMBEDDED_SIGNUP',event:'FINISH',data:{waba_id:12,phone_number_id:22}
          }}));
          callback({authResponse:{code:'fresh'}});
        }};
        window.fbAsyncInit?.();
      `,
    }),
  );
  const exchanges: unknown[] = [];
  await page.route('**/rpc/integrations/whatsapp/finish', async (route) => {
    exchanges.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        json: {
          id: 'pending',
          wabaId: '12',
          businessName: 'Acme',
          phones: [{ id: '22', display_phone_number: '+1 800 2222', status: 'CONNECTED' }],
        },
      },
    });
  });
  await page.goto(accounts);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await panel.getByRole('button', { name: 'Continue with Meta' }).click();
  await expect(panel.getByRole('status')).toContainText('allow pop-ups');
  await expect(panel.getByRole('note')).toContainText('HTTPS');
  const retry = panel.getByRole('button', { name: 'Open Meta again' });
  await expectAccessible(page, retry);
  await retry.click();
  await expect(panel.getByLabel('WhatsApp number')).toBeVisible();
  expect(exchanges).toEqual([{ json: { code: 'fresh', wabaId: '12', phoneNumberId: '22' } }]);
});

test('the WhatsApp composer guards location coordinates and keeps notes private', async ({
  api,
  page,
  plugin,
  request,
}) => {
  const key = await messengerIn(await pluginApi(api, request), {});
  const visitor = await visitorOf(request, plugin, key);
  const conversationId = await visitor.write('Where is your office?');
  const Row = z.record(z.string(), z.unknown());
  const Envelope = z.looseObject({ json: Row });
  await page.route('**/rpc/conversations/get', async (route) => {
    const response = await route.fetch();
    const envelope = Envelope.parse(await response.json());
    const json = { ...envelope.json, kind: 'whatsapp', integrationName: 'Acme' };
    await route.fulfill({ response, json: { ...envelope, json } });
  });
  await page.route('**/rpc/conversations/messages/list', async (route) => {
    const response = await route.fetch();
    const envelope = Envelope.parse(await response.json());

    const messages = z
      .array(Row)
      .parse(envelope.json.messages)
      .map((row) =>
        row.customerId
          ? { ...row, createdAt: new Date(Date.now() - 90_000_000).toISOString() }
          : row,
      );

    await route.fulfill({ response, json: { ...envelope, json: { ...envelope.json, messages } } });
  });
  await page.goto(`${INBOX}?conversationId=${conversationId}`);
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await page.getByRole('button', { name: 'Location', exact: true }).click();
  await expect(page.getByText(/24-hour WhatsApp reply window/)).toBeVisible();
  await page.getByRole('textbox', { name: 'Reply' }).fill('Acme');
  await page.getByLabel('Latitude').fill('91');
  await page.getByLabel('Longitude').fill('12');
  await expect(send).toBeDisabled();
  await page.getByLabel('Latitude').fill('48');
  await expect(send).toBeEnabled();
  await expectAccessible(page, send);
  await page.getByRole('button', { name: 'Reply buttons', exact: true }).click();
  await expect(send).toBeDisabled();
  const label = page.getByPlaceholder('Type a label and press Enter');
  await label.fill('Yes');
  await label.press('Enter');
  await expect(send).toBeEnabled();
  await page.getByRole('tab', { name: 'Internal note' }).click();
  await expect(page.getByRole('button', { name: 'Reply buttons', exact: true })).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Internal note' })).toBeVisible();
});

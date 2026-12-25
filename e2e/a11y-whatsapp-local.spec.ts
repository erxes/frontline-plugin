import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { build } from 'vite-plus';
import { expect, expectAccessible, test } from './fixtures.ts';

const local = 'http://localhost:3500';
const workspace = 'https://acme.xos.e2e.test';
const site = 'https://signup.e2e.test';
const signup = site + '/ui/whatsapp-signup.html';
const sdk = 'https://connect.facebook.net/en_US/sdk.js';

// The production image deliberately omits the local window. Build both ends for
// two isolated origins in Chromium, without a tunnel, login or live Meta account.
const serveSignup = async (context: BrowserContext) => {
  const root = resolve(import.meta.dirname, '../ui/src/modules/integrations');

  const bundles = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: 'error',
    define: {
      'import.meta.env.DEV': 'true',
      'import.meta.env.PUBLIC_WHATSAPP_LOCAL_ORIGIN': JSON.stringify(local),
    },
    build: {
      write: false,
      cssMinify: false,
      lib: {
        entry: { launch: resolve(root, 'signupPopup.ts'), popup: resolve(root, 'signupWindow.ts') },
        formats: ['es'],
        fileName: (_, name) => name + '.js',
        cssFileName: 'theme',
      },
    },
  });

  for (const bundle of [bundles].flat()) {
    if (!('output' in bundle)) throw new Error('Expected a one-off signup build');

    for (const asset of bundle.output) {
      const body = asset.type === 'chunk' ? asset.code : asset.source;
      const contentType = asset.type === 'chunk' ? 'application/javascript' : 'text/css';
      await context.route('**/' + asset.fileName, (route) =>
        route.fulfill({ contentType, body: typeof body === 'string' ? body : Buffer.from(body) }),
      );
    }
  }

  const html = await readFile(resolve(root, 'signupWindow.html'), 'utf8');
  await context.route(signup + '?*', (route) => {
    const opener = new URL(route.request().url()).searchParams.get('opener');
    const written = opener === workspace ? encodeURIComponent(workspace) : '';

    return route.fulfill({
      contentType: 'text/html',
      body: html.replace(
        '</head>',
        `${written && `<meta name="signup-opener" content="${written}">`}<link rel="stylesheet" href="/theme.css"><script type="module" src="/popup.js"></script></head>`,
      ),
    });
  });
  await context.route(
    /^(http:\/\/localhost:350[01]|https:\/\/[a-z]+\.xos\.e2e\.test)\/$/,
    (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<button>Open secure signup</button><output></output>
        <script type="module">
          import { popupSignup } from '/launch.js';
          const output = document.querySelector('output');
          const app = { appId: '123', configId: '456', graphVersion: 'v25.0' };
          const copy = { title: 'WhatsApp Business', description: 'Select a number', loading: 'Loading',
            open: 'Continue with Meta', reopen: 'Retry', help: 'Finish in Meta', cancelled: 'Cancelled', failed: 'Failed' };
          document.querySelector('button').onclick = async () => {
            try {
              const result = await popupSignup('${site}', app, copy, new AbortController().signal);
              output.textContent = JSON.stringify(result);
            } catch (error) {
              output.textContent = error.reason ?? 'cancelled';
            }
          };
        </script>`,
      }),
  );
};

const openSignup = async (page: Page, opener = local) => {
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Open secure signup' }).click();
  const popup = await opened;
  await expect(popup).toHaveURL(`${signup}?opener=${encodeURIComponent(opener)}`);

  return popup;
};

test('localhost can reopen HTTPS signup and receive the grant only on its private port', async ({
  context,
  page,
}) => {
  await serveSignup(context);
  await context.route(sdk, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.FB={init(){},login(callback, options) {
        if (window.opener || options.config_id !== '456' || options.response_type !== 'code') return;
        callback({authResponse:{code:'single-use'}});
        window.dispatchEvent(new MessageEvent('message',{origin:'https://www.facebook.com',data:{
          type:'WA_EMBEDDED_SIGNUP',event:'FINISH',data:{waba_id:'12',phone_number_id:'22'}
        }}));
      }};
      window.fbAsyncInit();`,
    }),
  );
  await page.goto(local);
  const first = await openSignup(page);
  await expect(first.getByRole('button', { name: 'Continue with Meta' })).toBeEnabled();
  await first.close();
  const result = page.getByRole('status');
  await expect(result).toHaveText('cancelled');
  const popup = await openSignup(page);
  const login = popup.getByRole('button', { name: 'Continue with Meta' });
  await expectAccessible(popup, login);
  await page.evaluate(() => {
    window.postMessage({ code: 'forged', wabaId: '78' }, location.origin);
  });
  await login.click();
  await expect(result).toHaveText('{"code":"single-use","wabaId":"12","phoneNumberId":"22"}');
  await expect(page).toHaveURL(local + '/');
  await expect.poll(() => popup.isClosed()).toBe(true);
});

test('an HTTPS workspace gets its grant from the one signup address, and no other site does', async ({
  context,
  page,
}) => {
  await serveSignup(context);
  await context.route(sdk, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.FB={init(){},login(callback) {
        callback({authResponse:{code:'single-use'}});
        window.dispatchEvent(new MessageEvent('message',{origin:'https://www.facebook.com',data:{
          type:'WA_EMBEDDED_SIGNUP',event:'FINISH',data:{waba_id:'12'}
        }}));
      }};
      window.fbAsyncInit();`,
    }),
  );
  await page.goto(workspace);
  const popup = await openSignup(page, workspace);
  await popup.getByRole('button', { name: 'Continue with Meta' }).click();
  await expect(page.getByRole('status')).toHaveText('{"code":"single-use","wabaId":"12"}');

  await page.goto('https://other.xos.e2e.test');
  const refused = await openSignup(page, 'https://other.xos.e2e.test');
  // This development build still waits for localhost, then gives up.
  await expect(refused.getByRole('status')).toContainText('from your erxes window', {
    timeout: 20_000,
  });
  await expect(refused.getByRole('button')).toBeHidden();
});

test('the signup page refuses a direct visit and reports a blocked window or unavailable SDK', async ({
  context,
  page,
}) => {
  await serveSignup(context);
  await context.route(sdk, (route) => route.abort());
  await page.goto(signup + '?direct');
  await expect(page.getByRole('button')).toBeHidden();
  await expect(page.getByRole('status')).toContainText('from your erxes window');
  await page.goto('http://localhost:3501');
  await page.getByRole('button').click();
  await expect(page.getByRole('status')).toHaveText('unavailable');
  expect(context.pages()).toHaveLength(1);
  await page.goto(local);
  await page.evaluate(() => {
    window.open = () => null;
  });
  await page.getByRole('button').click();
  await expect(page.getByRole('status')).toHaveText('blocked');
  await page.reload();
  await page.getByRole('button').click();
  await expect(page.getByRole('status')).toHaveText('unavailable');
  await expect.poll(() => context.pages().length).toBe(1);
});

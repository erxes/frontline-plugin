import { z } from 'zod';
import { prepareSignup, signUp } from './embeddedSignup.ts';
import { CLOSE, localOrigin, READY, START, WindowCopy } from './signupPopup.ts';
import './signupWindow.css';

const Start = z.object({
  type: z.literal(START),
  appId: z.string().regex(/^\d+$/),
  configId: z.string().regex(/^\d+$/),
  graphVersion: z.string(),
  copy: WindowCopy,
});

const status = document.querySelector('output');
const button = document.querySelector('button');

const show = (text: string) => {
  if (status) status.textContent = text;
};

const start = async (app: z.output<typeof Start>, port: MessagePort) => {
  if (!button) return;
  const { copy } = app;
  const title = document.querySelector('h1');
  const description = document.getElementById('intro');

  if (title) title.textContent = copy.title;

  if (description) description.textContent = copy.description;
  button.textContent = copy.loading;
  const sdk = await prepareSignup(app).catch(() => null);

  if (!sdk) {
    button.hidden = true;
    show(copy.failed);
    port.postMessage(null);

    return;
  }

  let current: AbortController | undefined;
  button.disabled = false;
  button.textContent = copy.open;

  const launch = async () => {
    current?.abort();
    const attempt = new AbortController();
    current = attempt;
    button.textContent = copy.reopen;
    show(copy.help);
    const result = await signUp(sdk, app.configId, attempt.signal).catch(() => null);

    if (attempt.signal.aborted) return;

    if (result) {
      button.disabled = true;
      port.postMessage(result);
    } else {
      button.textContent = copy.open;
      show(copy.cancelled);
    }
  };

  button.addEventListener('click', () => void launch());
  window.addEventListener('pagehide', () => current?.abort(), { once: true });
};

// A cross-origin WindowProxy does not share this realm's Window prototype.
const isOpener = (target: unknown): target is Window =>
  typeof target === 'object' && target !== null && target === window.opener;

const disconnected = () => {
  if (button) button.hidden = true;
  show('Open WhatsApp signup from your erxes window.');
};

/** The one window this page answers: the address the API wrote in, or the development one. */
const trustedOrigin = () => {
  const written = document.querySelector<HTMLMetaElement>('meta[name="signup-opener"]')?.content;

  return written ? decodeURIComponent(written) : localOrigin;
};

const initialize = () => {
  const opener: unknown = window.opener;
  const trusted = trustedOrigin();

  if (!trusted || location.protocol !== 'https:' || window.top !== window || !isOpener(opener))
    return disconnected();

  const timeout = setTimeout(() => {
    window.removeEventListener('message', receive);
    disconnected();
  }, 15000);

  const receive = (event: MessageEvent<unknown>) => {
    const port = event.ports[0];

    if (event.origin !== trusted || event.source !== opener || !port) return;
    const app = Start.safeParse(event.data).data;

    if (!app) return;
    clearTimeout(timeout);
    window.removeEventListener('message', receive);
    // From here the private port is enough. Third-party scripts never get the erxes opener.
    window.opener = null;
    port.addEventListener('message', (reply: MessageEvent<unknown>) => {
      if (reply.data === CLOSE) window.close();
    });
    port.start();
    void start(app, port);
  };

  window.addEventListener('message', receive);
  opener.postMessage(READY, trusted);
};

initialize();

import { z } from 'zod';
import { type App, SignupResult } from './embeddedSignup.ts';

export const READY = 'frontline:whatsapp-ready';
export const START = 'frontline:whatsapp-start';
export const CLOSE = 'frontline:whatsapp-close';

// Only a development build can return a code to one explicitly trusted loopback origin. Every
// other opener is HTTPS and on the API's list (api opener.ts).
const configured: unknown = import.meta.env.DEV
  ? import.meta.env.PUBLIC_WHATSAPP_LOCAL_ORIGIN
  : undefined;

export const localOrigin = z
  .url({ protocol: /^http$/, hostname: /^(localhost|127\.0\.0\.1|\[::1\])$/ })
  .refine((value) => new URL(value).origin === value)
  .safeParse(configured).data;

export const WindowCopy = z.object({
  title: z.string(),
  description: z.string(),
  loading: z.string(),
  open: z.string(),
  reopen: z.string(),
  help: z.string(),
  cancelled: z.string(),
  failed: z.string(),
});

export class SignupWindowError extends Error {
  readonly reason: 'blocked' | 'unavailable';

  constructor(reason: SignupWindowError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

/** Only this attempt's HTTPS window gets a private port. No session or grant goes in a URL. */
export const popupSignup = (
  origin: string,
  { appId, configId, graphVersion }: App,
  copy: z.output<typeof WindowCopy>,
  signal: AbortSignal,
) =>
  new Promise<z.output<typeof SignupResult>>((resolve, reject) => {
    const trusted = location.protocol === 'https:' || location.origin === localOrigin;

    if (!trusted || new URL(origin).protocol !== 'https:') {
      reject(new SignupWindowError('unavailable'));

      return;
    }

    const url = new URL('/ui/whatsapp-signup.html', origin);
    url.searchParams.set('opener', location.origin);
    const popup = window.open(url, '_blank', 'popup,width=560,height=640');

    if (!popup) {
      reject(new SignupWindowError('blocked'));

      return;
    }

    const events = new AbortController();
    const channel = new MessageChannel();
    let paired = false;

    const clear = () => {
      events.abort();
      clearInterval(poll);
      clearTimeout(timeout);

      if (paired) channel.port1.postMessage(CLOSE);
      else popup.close();
      channel.port1.close();
    };

    const cancel = () => {
      clear();
      reject(new Error('WhatsApp signup was closed'));
    };

    const unavailable = () => {
      clear();
      reject(new SignupWindowError('unavailable'));
    };

    const poll = setInterval(() => {
      if (popup.closed) cancel();
    }, 500);

    // Allow time for a tunnel's confirmation screen, but report a dead site promptly.
    let timeout = setTimeout(unavailable, 60000);

    const ready = (event: MessageEvent<unknown>) => {
      if (event.origin !== origin || event.source !== popup || event.data !== READY) return;
      window.removeEventListener('message', ready);
      paired = true;
      clearTimeout(timeout);
      timeout = setTimeout(cancel, 600000);
      channel.port1.addEventListener(
        'message',
        (reply: MessageEvent<unknown>) => {
          const result = SignupResult.safeParse(reply.data);

          if (!result.success) return unavailable();
          clear();
          resolve(result.data);
        },
        { once: true, signal: events.signal },
      );
      channel.port1.start();
      popup.postMessage({ type: START, appId, configId, graphVersion, copy }, origin, [
        channel.port2,
      ]);
    };

    signal.addEventListener('abort', cancel, { signal: events.signal });
    window.addEventListener('pagehide', cancel, { signal: events.signal });
    window.addEventListener('message', ready, { signal: events.signal });
  });

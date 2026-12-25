import { z } from 'zod';
import type { orpc } from '~/orpc.ts';

export type App = Awaited<ReturnType<typeof orpc.integrations.whatsapp.config.call>>;

export const SignupResult = z.object({
  code: z.string().min(1).max(8192),
  wabaId: z.string().regex(/^\d+$/),
  phoneNumberId: z.string().regex(/^\d+$/).optional(),
});

interface SDK {
  init: (options: { appId: string; version: string; xfbml: boolean; cookie: boolean }) => void;
  login: (callback: (result: unknown) => void, options: Record<string, unknown>) => void;
}

declare global {
  interface Window {
    FB?: SDK;
    fbAsyncInit?: () => void;
  }
}

const src = 'https://connect.facebook.net/en_US/sdk.js';

// sdk.js installs a temporary FB that only queues calls. The bundle replaces it
// before fbAsyncInit. Keeping the first object can strand a click in its queue.
const load = () =>
  new Promise<SDK>((resolve, reject) => {
    if (window.FB && !('__buffer' in window.FB)) {
      resolve(window.FB);

      return;
    }

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    const script = existing ?? document.createElement('script');
    const previous = window.fbAsyncInit;

    const cleanup = () => {
      clearTimeout(timer);
      script.removeEventListener('error', fail);

      if (window.fbAsyncInit === ready) window.fbAsyncInit = previous;
    };

    const fail = () => {
      cleanup();

      if (!existing) script.remove();
      reject(new Error('Meta SDK unavailable'));
    };

    const ready = () => {
      if (window.FB) {
        cleanup();
        resolve(window.FB);
      } else fail();

      previous?.();
    };

    const timer = setTimeout(fail, 15000);
    window.fbAsyncInit = ready;
    script.addEventListener('error', fail, { once: true });

    if (!existing) {
      script.async = true;
      script.src = src;
      document.head.append(script);
    }
  });

export const prepareSignup = async (app: Pick<App, 'appId' | 'graphVersion'>) => {
  const sdk = await load();
  sdk.init({ appId: app.appId, version: app.graphVersion, xfbml: false, cookie: false });

  return sdk;
};

// Session info can carry a numeric ID. Never round an unsafe integer to another account.
const SignupId = z.union([z.string().min(1), z.int().positive()]).transform(String);

const EventData = z.object({
  type: z.literal('WA_EMBEDDED_SIGNUP'),
  event: z.string(),
  data: z.object({ waba_id: SignupId.optional(), phone_number_id: SignupId.optional() }).optional(),
});

const Auth = z.object({ authResponse: z.object({ code: z.string().min(1) }) });

const eventData = (event: MessageEvent<unknown>) => {
  if (
    ![
      'https://www.facebook.com',
      'https://web.facebook.com',
      'https://business.facebook.com',
      'https://facebook.com',
    ].includes(event.origin)
  )
    return;
  const data = event.data;

  if (typeof data === 'string') {
    try {
      return EventData.safeParse(JSON.parse(data)).data;
    } catch {
      return;
    }
  }

  return EventData.safeParse(data).data;
};

/** FB.login and the popup message can arrive in either order. Listen only for this attempt. */
export const signUp = (sdk: SDK, configId: string, signal: AbortSignal) =>
  new Promise<z.output<typeof SignupResult>>((resolve, reject) => {
    let code: string | undefined;
    let details: z.infer<typeof EventData>['data'];
    const events = new AbortController();

    const close = () => {
      clearTimeout(timer);
      events.abort();
    };

    const stop = () => {
      close();
      reject(new Error('WhatsApp signup was cancelled or incomplete'));
    };

    let timer = setTimeout(stop, 300000);

    const finish = () => {
      if (!code || !details?.waba_id) return;
      close();
      resolve({ code, wabaId: details.waba_id, phoneNumberId: details.phone_number_id });
    };

    signal.addEventListener('abort', stop, { signal: events.signal });
    window.addEventListener(
      'message',
      (event) => {
        const info = eventData(event);

        if (!info) return;

        if (info.event === 'CANCEL' || info.event === 'ERROR') return stop();

        if (
          ['FINISH', 'FINISH_ONLY_WABA', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'].includes(
            info.event,
          )
        ) {
          details = info.data;
          finish();
        }
      },
      { signal: events.signal },
    );

    try {
      sdk.login(
        (result) => {
          if (events.signal.aborted) return;
          code = Auth.safeParse(result).data?.authResponse.code;

          if (!code) return stop();
          clearTimeout(timer);
          timer = setTimeout(stop, 10000);
          finish();
        },
        {
          config_id: configId,
          response_type: 'code',
          override_default_response_type: true,
          extras: { setup: {} },
        },
      );
    } catch (error) {
      close();
      reject(new Error('Meta signup failed', { cause: error }));
    }
  });

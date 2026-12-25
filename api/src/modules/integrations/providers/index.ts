import type { Provider, ProviderName, WebhookSource } from '../provider.ts';
import { call, callpro } from './call/call.ts';
import { discord } from './discord.ts';
import { mail } from './mail.ts';
import { facebook, instagram } from './meta.ts';
import { metaWebhook } from './metaWebhook.ts';
import { whatsapp } from './whatsapp/send.ts';
import { telegram } from './telegram.ts';
import { telegramWebhook } from './telegramWebhook.ts';

const PROVIDERS: Record<ProviderName, Provider> = {
  facebook,
  instagram,
  whatsapp,
  telegram,
  discord,
  mail,
  call,
  callpro,
};

/** The provider of an account row. */
export const providerOf = (name: ProviderName) => PROVIDERS[name];

/** The webhooks at `/api/public/webhooks/<name>`. */
export const WEBHOOKS: Record<string, WebhookSource | undefined> = {
  meta: metaWebhook,
  telegram: telegramWebhook,
};

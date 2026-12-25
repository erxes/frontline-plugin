import { clientAs } from '#/test/member.ts';
import { type ProviderCall, signedByMeta } from './fakes.ts';

const granted = {
  is_valid: true,
  type: 'SYSTEM_USER',
  app_id: '123',
  scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'],
};

export const business =
  (wabaId: string, phone = '1001', overrides: Record<string, unknown> = {}) =>
  (call: ProviderCall) => {
    const path = call.url.pathname;

    if (path.endsWith('/oauth/access_token')) return { access_token: 'business-token' };

    if (path.endsWith('/debug_token')) return { data: { ...granted, ...overrides } };

    if (path.endsWith('/' + wabaId))
      return { id: wabaId, name: 'Acme', owner_business_info: { id: '76' } };

    if (path.endsWith('/phone_numbers'))
      return {
        data: [
          {
            id: phone,
            display_phone_number: '+1 800 1111',
            verified_name: 'Acme',
            status: 'CONNECTED',
          },
          { id: phone + '2', display_phone_number: '+1 800 2222', status: 'PENDING' },
        ],
      };

    if (path.endsWith('/register') || path.endsWith('/subscribed_apps')) return { success: true };
    throw new Error(`Unexpected WhatsApp call to ${path}`);
  };

export const signup = async (orgId: string, wabaId: string, phoneNumberId?: string) =>
  clientAs(orgId).integrations.whatsapp.finish({ code: 'signup-code', wabaId, phoneNumberId });

export const connectPhone = async (orgId: string, wabaId: string, phoneNumberId: string) => {
  const owner = clientAs(orgId);
  const channel = await owner.channels.create({ name: 'WhatsApp support' });
  const { id } = await signup(orgId, wabaId, phoneNumberId);

  const account = await owner.integrations.whatsapp.connect({
    id,
    phoneNumberId,
    channelId: channel.id,
  });

  return { owner, account };
};

export const from = '15553334444';

export const question = {
  from,
  id: 'wamid.question',
  type: 'text',
  text: { body: 'Hello' },
  timestamp: '1777000000',
};

export const batch = (
  wabaId: string,
  phone: string,
  messages: unknown[],
  statuses: unknown[] = [],
) =>
  JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: wabaId,
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: phone },
              contacts: [{ wa_id: from, profile: { name: 'Alice' } }],
              messages,
              statuses,
            },
          },
        ],
      },
    ],
  });

export const signature = (raw: string) => signedByMeta(raw, 'test-whatsapp-app-secret');

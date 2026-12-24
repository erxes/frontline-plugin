import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { config } from '#/config.ts';
import { AccountRefused } from '../../provider.ts';
import { providerApi, ProviderRefused } from '../../providerApi.ts';

export const graphVersion = 'v25.0';
export const MetaId = z.string().regex(/^\d{1,40}$/);
export const Secret = z.object({ token: z.string().min(1) });

export const Settings = z.object({
  wabaId: MetaId,
  businessId: MetaId.nullable(),
  businessName: z.string(),
  displayPhoneNumber: z.string(),
  verifiedName: z.string().optional(),
});

const Failure = z.object({ error: z.object({ code: z.number() }) });

/** Never echo Graph's request parameters or provider error text into a job log or the UI. */
export const explanation = (code?: number) => {
  switch (code) {
    case 190:
    case 10:
    case 200:
    case 131005:
      return 'WhatsApp access expired or was refused. Reconnect the number.';
    case 131047:
      return 'The 24-hour WhatsApp reply window closed. Wait for the customer to write again.';
    case 131026:
      return 'WhatsApp could not deliver to this number.';
    case 133005:
    case 133006:
      return 'Check the six-digit WhatsApp registration PIN.';
    case 133016:
      return 'Too many registration attempts. Wait 72 hours before trying again.';
    case 133010:
      return 'Reconnect the number to register it with WhatsApp.';
    default:
      return code ? `WhatsApp error ${code}` : 'WhatsApp did not accept the request.';
  }
};

export const graph = (token?: string) =>
  providerApi({
    name: 'WhatsApp',
    prefix: `https://graph.facebook.com/${graphVersion}`,
    redirect: 'error',
    headers: token ? { authorization: `Bearer ${token}` } : {},
    readError: (body, status) => {
      const code = Failure.safeParse(body).data?.error.code;
      const deadToken = status === 401 || [190, 10, 200, 131005].includes(code ?? 0);

      return {
        code,
        deadToken,
        why: deadToken || code ? explanation(deadToken ? 190 : code) : undefined,
      };
    },
  });

export const setupError = (error: unknown): never => {
  if (error instanceof ORPCError) throw error;
  throw new ORPCError('BAD_REQUEST', {
    message:
      error instanceof ProviderRefused || error instanceof AccountRefused
        ? error.message
        : 'WhatsApp setup failed. Check the app configuration and try again.',
    cause: error,
  });
};

export const appSettings = () => {
  const { appId, appSecret, configId, verifyToken } = config.whatsapp;

  if (!appId || !appSecret || !configId || !verifyToken) {
    const missing = [
      !appId && 'WHATSAPP_APP_ID',
      !appSecret && 'WHATSAPP_APP_SECRET',
      !configId && 'WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID',
      !verifyToken && 'WHATSAPP_VERIFY_TOKEN',
    ].filter(Boolean);

    throw new ORPCError('BAD_REQUEST', {
      message: `Configure WhatsApp Embedded Signup on this server. Set ${missing.join(', ')} and restart Frontline.`,
    });
  }

  if (configId === appId || !MetaId.safeParse(configId).success || !MetaId.safeParse(appId).success)
    throw new ORPCError('BAD_REQUEST', {
      message:
        'Use the numeric app ID and the separate WhatsApp configuration ID from Facebook Login for Business.',
    });

  return { appId, appSecret, configId, verifyToken };
};

const Token = z.object({ access_token: z.string().min(1) });

const Grants = z.object({
  data: z.object({
    is_valid: z.boolean(),
    type: z.string(),
    app_id: z.string(),
    scopes: z.array(z.string()).default([]),
    expires_at: z.number().optional(),
    data_access_expires_at: z.number().optional(),
    granular_scopes: z
      .array(z.object({ scope: z.string(), target_ids: z.array(z.string()).optional() }))
      .default([]),
  }),
});

const required = ['whatsapp_business_management', 'whatsapp_business_messaging'];

export const validateToken = async (token: string, wabaId: string) => {
  const { appId, appSecret } = appSettings();

  const { data } = Grants.parse(
    await graph(`${appId}|${appSecret}`)
      .get('debug_token', { searchParams: { input_token: token } })
      .json(),
  );

  const expired = [data.expires_at, data.data_access_expires_at].some(
    (time) => time && time * 1000 <= Date.now(),
  );

  if (
    !data.is_valid ||
    data.type !== 'SYSTEM_USER' ||
    expired ||
    data.app_id !== appId ||
    required.some((scope) => !data.scopes.includes(scope)) ||
    data.granular_scopes.some(
      (g) => required.includes(g.scope) && g.target_ids && !g.target_ids.includes(wabaId),
    )
  )
    throw new AccountRefused(
      'Grant this app WhatsApp business management and messaging access to the selected account.',
    );
};

export const Phone = z.object({
  id: MetaId,
  display_phone_number: z.string().min(1),
  verified_name: z.string().optional(),
  status: z.string().min(1),
});

export const numberDetails = (
  business: Pick<z.infer<typeof Settings>, 'wabaId' | 'businessId' | 'businessName'>,
  phone: z.infer<typeof Phone>,
) => ({
  name: [phone.verified_name ?? business.businessName, phone.display_phone_number].join(' · '),
  config: {
    ...business,
    displayPhoneNumber: phone.display_phone_number,
    verifiedName: phone.verified_name,
  },
});

const Page = z.object({
  data: z.array(Phone),
  paging: z
    .object({
      next: z.string().optional(),
      cursors: z.object({ after: z.string() }).optional(),
    })
    .optional(),
});

/** Follow cursors on the fixed Graph host, never a URL containing an access token. */
const phonesOf = async (
  token: string,
  wabaId: string,
  after?: string,
): Promise<z.output<typeof Phone>[]> => {
  const page = Page.parse(
    await graph(token)
      .get(`${wabaId}/phone_numbers`, {
        searchParams: {
          fields: 'id,display_phone_number,verified_name,status',
          limit: 100,
          ...(after && { after }),
        },
      })
      .json(),
  );

  const next = page.paging?.next && page.paging.cursors?.after;

  return next && next !== after
    ? [...page.data, ...(await phonesOf(token, wabaId, next))]
    : page.data;
};

const Business = z.object({
  id: MetaId,
  name: z.string(),
  owner_business_info: z.object({ id: MetaId }).nullish(),
});

export const exchange = async (code: string, wabaId: string) => {
  const { appId, appSecret } = appSettings();

  const { access_token: token } = Token.parse(
    await graph()
      .get('oauth/access_token', {
        searchParams: { client_id: appId, client_secret: appSecret, code },
      })
      .json(),
  );

  return inspect(token, wabaId);
};

/** The business account and numbers a token reaches, once Meta vouches for the grant. */
export const inspect = async (token: string, wabaId: string) => {
  await validateToken(token, wabaId);

  const business = Business.parse(
    await graph(token)
      .get(wabaId, { searchParams: { fields: 'id,name,owner_business_info' } })
      .json(),
  );

  if (business.id !== wabaId)
    throw new AccountRefused('WhatsApp returned a different business account.');

  return { token, business, phones: await phonesOf(token, wabaId) };
};

export const selectedPhone = async (token: string, wabaId: string, id: string) => {
  const phone = (await phonesOf(token, wabaId)).find((number) => number.id === id);

  if (!phone || phone.status === 'BANNED')
    throw new AccountRefused(
      'Select an available phone number belonging to this WhatsApp Business Account.',
    );

  return phone;
};

const Component = z.object({
  type: z.string(),
  format: z.string().optional(),
  text: z.string().optional(),
  buttons: z.array(z.object({ type: z.string(), url: z.string().optional() })).optional(),
});

const Template = z.object({
  name: z.string(),
  language: z.string(),
  status: z.string(),
  category: z.string(),
  components: z.array(Component),
});

const TemplatePage = z.object({
  data: z.array(Template),
  paging: Page.shape.paging,
});

/** Every message template of the business account, following cursors on the Graph host. */
export const templatesOf = async (
  token: string,
  wabaId: string,
  after?: string,
): Promise<z.output<typeof Template>[]> => {
  const page = TemplatePage.parse(
    await graph(token)
      .get(`${wabaId}/message_templates`, {
        searchParams: {
          fields: 'name,language,status,category,components',
          limit: 100,
          ...(after && { after }),
        },
      })
      .json(),
  );

  const next = page.paging?.next && page.paging.cursors?.after;

  return next && next !== after
    ? [...page.data, ...(await templatesOf(token, wabaId, next))]
    : page.data;
};

const Success = z.object({ success: z.literal(true) });

export const subscribe = async (token: string, wabaId: string, method: 'POST' | 'DELETE') => {
  Success.parse(await graph(token)(`${wabaId}/subscribed_apps`, { method }).json());
};

export const register = async (token: string, phoneId: string, pin?: string) => {
  if (!pin)
    throw new ORPCError('BAD_REQUEST', {
      message: 'Enter the six-digit PIN for this WhatsApp number.',
    });
  Success.parse(
    await graph(token)
      .post(`${phoneId}/register`, { json: { messaging_product: 'whatsapp', pin } })
      .json(),
  );
};

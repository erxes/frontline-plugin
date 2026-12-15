import { z } from 'zod';
import { logger } from '#/logger.ts';
import { ProviderRefused } from '../providerApi.ts';
import { graph } from './metaGraph.ts';

/** What frontline reads of a page: its token, and its linked Instagram account. */
const PAGE_FIELDS = 'id,name,access_token,instagram_business_account{id,username}';

const LISTED_FIELDS = `${PAGE_FIELDS},tasks`;

export const Page = z.object({
  id: z.string(),
  name: z.string(),
  access_token: z.string(),
  tasks: z.array(z.string()).optional(),
  instagram_business_account: z
    .object({ id: z.string(), username: z.string().optional() })
    .optional(),
});

export type Page = z.infer<typeof Page>;

/** A page the connection could not connect, and Meta's reason. */
export interface RefusedPage {
  pageId: string;
  name: string | null;
  reason: string;
}

const Listed = z.object({ data: z.array(Page) });

const Debugged = z.object({
  data: z.object({
    is_valid: z.boolean().optional(),
    scopes: z.array(z.string()).optional(),
    granular_scopes: z
      .array(z.object({ scope: z.string(), target_ids: z.array(z.string()).optional() }))
      .optional(),
    error: z.object({ message: z.string() }).optional(),
  }),
});

export const debugToken = async (token: string, app: { appId: string; appSecret: string }) =>
  Debugged.parse(
    await graph('debug_token', `${app.appId}|${app.appSecret}`, { query: { input_token: token } }),
  ).data;

/** Meta's codes for a permission the login lacks: 10, and 200 to 299. */
const lacksPermission = (code: number | undefined) =>
  code !== undefined && (code === 10 || (code >= 200 && code <= 299));

/**
 * Why a page didn't connect. A permission the login didn't give for the page reads as what to
 * do about it, with Meta's code to look up; anything else as Meta said it.
 */
export const reasonOf = (error: unknown) => {
  if (error instanceof ProviderRefused && lacksPermission(error.code))
    return `erxes may not use this page yet: in Facebook's Settings › Business integrations, edit erxes, tick this page for every permission and connect again (Meta error ${error.code})`;

  return error instanceof Error ? error.message : 'Meta did not answer';
};

/** The connection's app as core gives it; without both, Meta can't be asked about the login. */
interface App {
  appId: string | null;
  appSecret: string | null;
}

/**
 * The pages the login granted, by id: Meta names each page the person ticked in its "choose
 * pages" step under `pages_show_list`. Asked with the connection's own app.
 */
const grantedIds = async (accessToken: string, { appId, appSecret }: App) => {
  if (!appId || !appSecret) return [];

  const debugged = await debugToken(accessToken, { appId, appSecret });

  return (debugged.granular_scopes ?? [])
    .filter((granted) => granted.scope === 'pages_show_list')
    .flatMap((granted) => granted.target_ids ?? []);
};

/**
 * The pages a Facebook connection may connect: those `me/accounts` lists, and those the login
 * granted that it leaves out. Meta lists only pages the person runs as a classic admin, so a
 * page they reach through a Business portfolio or the new Pages experience comes by its id.
 * A granted page Meta won't give comes back refused, with its reason.
 */
export const pagesOf = async (
  accessToken: string,
  app: App,
): Promise<{ pages: Page[]; refused: RefusedPage[] }> => {
  const listed = Listed.parse(
    await graph('me/accounts', accessToken, { query: { fields: LISTED_FIELDS, limit: '100' } }),
  ).data;

  const granted = await grantedIds(accessToken, app).catch((error: unknown) => {
    logger.warn({ err: error }, 'Meta did not say which pages the login granted');

    return [];
  });

  const known = new Set(listed.map((page) => page.id));
  const unlisted = [...new Set(granted)].filter((id) => !known.has(id));

  const fetched = await Promise.all(
    unlisted.map((pageId) =>
      graph(pageId, accessToken, { query: { fields: PAGE_FIELDS } }).then(
        (body) => ({ page: Page.parse(body) }),
        (error: unknown) => ({ refused: { pageId, name: null, reason: reasonOf(error) } }),
      ),
    ),
  );

  return {
    pages: [...listed, ...fetched.flatMap((each) => ('page' in each ? [each.page] : []))],
    refused: fetched.flatMap((each) => ('refused' in each ? [each.refused] : [])),
  };
};

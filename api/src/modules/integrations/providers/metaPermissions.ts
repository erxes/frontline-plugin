import { z } from 'zod';
import { withOrg } from '#/db/client.ts';
import { readsWithCore } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { AccountRefused, type AccountRow } from '../provider.ts';
import { ProviderRefused } from '../providerApi.ts';
import { FACEBOOK_SETTINGS, metaAppOf } from './metaConnection.ts';
import { askMeta, metaAccount } from './metaGraph.ts';
import { debugToken } from './metaPages.ts';

const REQUIRED = {
  facebook: ['pages_messaging'],
  instagram: ['instagram_manage_messages', 'instagram_manage_comments'],
};

const MESSAGING_TASK = 'MESSAGING';

const Config = z.object({
  pageId: z.string().optional(),
  tasks: z.array(z.string()).default([]),
});

type Debugged = Awaited<ReturnType<typeof debugToken>>;

const refusedWith = (message: string): Debugged => ({ is_valid: false, error: { message } });

const debugged = async (row: AccountRow, token: string) => {
  const app = await metaAppOf(row);

  if (!app) return refusedWith('No Meta app to check it with');

  return askMeta(
    debugToken(token, app).catch((error: unknown) => {
      const refused =
        error instanceof AccountRefused ||
        (error instanceof ProviderRefused && error.status >= 400 && error.status < 500);

      if (refused) return refusedWith(error.message);

      throw error;
    }),
  );
};

const granted = ({ scopes = [], granular_scopes: granular = [] }: Debugged, ids: string[]) => {
  const held = new Set(
    granular
      .filter(({ target_ids: targets }) => !targets || targets.some((id) => ids.includes(id)))
      .map(({ scope }) => scope),
  );

  const limited = new Set(granular.map(({ scope }) => scope));

  return (scope: string) => (limited.has(scope) ? held.has(scope) : scopes.includes(scope));
};

export const permissions = readsWithCore(
  PERMISSIONS.integrationView,
  z.object({ accountId: z.string() }),
  async (member, { accountId }) => {
    const { row, provider, token } = await withOrg(member.orgId, (tx) =>
      metaAccount(tx, accountId),
    );

    const { pageId, tasks = [] } = Config.safeParse(row.config).data ?? {};
    const found = await debugged(row, token);
    const holds = granted(found, pageId ? [pageId, row.externalId] : [row.externalId]);

    const tokenValid = found.is_valid === true;
    const missing = REQUIRED[provider].filter((scope) => !holds(scope));
    const hasMessagingTask = tasks.length > 0 ? tasks.includes(MESSAGING_TASK) : null;
    const lacking = [...missing, ...(hasMessagingTask === false ? [MESSAGING_TASK] : [])];
    const canPrivateReply = tokenValid && lacking.length === 0;

    return {
      canPrivateReply,
      tokenValid,
      hasMessagingPermission: tokenValid && missing.length === 0,
      hasMessagingTask,
      scopes: found.scopes ?? [],
      tasks,
      needsReconnect: !canPrivateReply,
      reconnectPath: FACEBOOK_SETTINGS,
      reason: canPrivateReply
        ? null
        : tokenValid
          ? `Missing ${lacking.join(', ')}`
          : (found.error?.message ?? 'Meta no longer takes the token'),
    };
  },
)
  .route({
    summary:
      "Check with Meta whether a connected page's or Instagram account's login may send private replies",
  })
  .output(
    z.object({
      canPrivateReply: z.boolean(),
      tokenValid: z.boolean(),
      hasMessagingPermission: z.boolean(),
      hasMessagingTask: z.boolean().nullable(),
      scopes: z.array(z.string()),
      tasks: z.array(z.string()),
      needsReconnect: z.boolean(),
      reconnectPath: z.string(),
      reason: z.string().nullable(),
    }),
  )
  .handler(({ context: { fromCore } }) => fromCore);

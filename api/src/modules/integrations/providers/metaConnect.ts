import type { DeliveredEvent, PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { config } from '#/config.ts';
import { core, refusedByCore } from '#/core.ts';
import { reportSoon } from '../catalog.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { readsWithCore, writesWithCore } from '#/orpc.ts';
import { recordCheck } from '../accounts.ts';
import { inOrder } from '../provider.ts';
import { providerOf } from './index.ts';
import { Account, checkInto, Into, metaKey, removeWebhookKeys, saveAccount } from '../store.ts';
import { logger } from '#/logger.ts';
import { subscribeToPage } from './meta.ts';
import { askMeta } from './metaGraph.ts';
import { queueMetaBackfill } from './metaFiles.ts';
import { type Page, pagesOf, reasonOf, type RefusedPage } from './metaPages.ts';
import { credentialsOf, FACEBOOK, FACEBOOK_SETTINGS, forgetConnection } from './metaConnection.ts';
import { holdMetaRoutes, routeThroughRelay } from './metaRelay.ts';

/** Core's event that a connection was added, changed, turned off or removed. */
export const CONNECTION_CHANGED = 'core.integration.changed';

/**
 * Core's refusal in words a member acts on: the owner hasn't approved frontline's use of the
 * organisation's Facebook connections, or the connection picked is gone.
 */
const askCore = <T>(call: Promise<T>) =>
  call.catch((error: unknown) => {
    if (error instanceof ORPCError && error.code === 'SCOPE_REQUIRED')
      throw new ORPCError('PRECONDITION_FAILED', {
        message:
          "Frontline may not use the organisation's Facebook connection yet: the owner approves it in Settings › Plugins",
      });

    if (refusedByCore(error))
      throw new ORPCError('BAD_REQUEST', {
        message:
          'That Facebook connection is gone or turned off: pick another, or connect Facebook in Settings › Integrations › Facebook',
      });

    throw error;
  });

/** The organisation's active Facebook connections in core, by name; never their tokens. */
const connections = readsWithCore(PERMISSIONS.integrationManage, z.object({}), async (member) =>
  askCore(core.forOrg(member.orgId).integrations.usable({ key: FACEBOOK })),
)
  .route({
    summary: "List your organization's active Facebook connections by name, without tokens",
  })
  .output(
    z.object({
      data: z.array(z.object({ id: z.string(), name: z.string() })),
      /** Core's page where an organisation connects Facebook, for when there is none. */
      settingsPath: z.string(),
    }),
  )
  .handler(({ context: { fromCore } }) => ({ ...fromCore, settingsPath: FACEBOOK_SETTINGS }));

/** The page's account, and its linked Instagram account's, both on the page's token. */
const accountsOf = (page: Page) => {
  const secret = { pageToken: page.access_token };
  const linked = page.instagram_business_account;
  const tasks = page.tasks ?? [];

  return [
    {
      provider: 'facebook' as const,
      externalId: page.id,
      name: page.name,
      config: { tasks },
      secret,
      webhookKey: metaKey('facebook', page.id),
    },
    ...(linked
      ? [
          {
            provider: 'instagram' as const,
            externalId: linked.id,
            name: linked.username ? `@${linked.username}` : page.name,
            config: { pageId: page.id, username: linked.username, tasks },
            secret,
            webhookKey: metaKey('instagram', linked.id),
          },
        ]
      : []),
  ];
};

/**
 * Subscribes the app to the page's events, and has meta-relay route the page and its Instagram
 * account here when the app is the install's, which the relay forwards. An organisation's own
 * app posts to its own webhook address.
 */
const subscribe = async (page: Page) => {
  const accounts = accountsOf(page);
  const appId = await subscribeToPage(page.id, page.access_token);

  if (appId === config.meta.appId)
    await Promise.all(
      accounts.map((account) => routeThroughRelay(account.provider, account.externalId)),
    );

  return accounts;
};

const NO_PAGES =
  "Facebook gave erxes no pages: sign in again and tick your pages in Facebook's step that asks which pages erxes may use";

/**
 * Subscribes each page on its own, so a page Meta refuses leaves the others connected. Every
 * refusal is logged with Meta's reason and comes back with the page.
 */
const subscribeEach = async (orgId: string, pages: Page[], refused: RefusedPage[]) => {
  const settled = await Promise.all(
    pages.map((page) =>
      subscribe(page).then(
        (accounts) => ({ accounts }),
        (error: unknown) => ({
          refused: { pageId: page.id, name: page.name, reason: reasonOf(error) },
        }),
      ),
    ),
  );

  const all = [...refused, ...settled.flatMap((each) => ('refused' in each ? [each.refused] : []))];

  for (const page of all) logger.warn({ orgId, ...page }, 'Meta refused a Facebook page');

  return {
    accounts: settled.flatMap((each) => ('accounts' in each ? each.accounts : [])),
    refused: all,
  };
};

/** The pages the connection may use (`pagesOf`), on the token core gives, used once and never stored. */
const connectionPages = async (orgId: string, connectionId: string) => {
  const { accessToken, appId, appSecret } = await askCore(credentialsOf(orgId, connectionId));

  return askMeta(pagesOf(accessToken, { appId, appSecret }));
};

/**
 * Subscribes the connection's pages, only those in `pageIds` when it names some, and the
 * Instagram account linked to each. A page Meta refuses is left out and named in `refused`; only
 * when no page connects does it fail.
 */
const pickedPages = async (orgId: string, connectionId: string, pageIds?: string[]) => {
  const found = await connectionPages(orgId, connectionId);
  const picked = pageIds && new Set(pageIds);
  const pages = picked ? found.pages.filter((page) => picked.has(page.id)) : found.pages;
  const refused = picked ? found.refused.filter((page) => picked.has(page.pageId)) : found.refused;

  return { pages, refused };
};

const subscribePages = async (
  tx: Tx,
  orgId: string,
  { pages, refused }: Awaited<ReturnType<typeof pickedPages>>,
) => {
  await holdMetaRoutes(
    tx,
    pages.flatMap(accountsOf).map((account) => account.webhookKey),
  );
  const done = await subscribeEach(orgId, pages, refused);

  if (done.accounts.length === 0)
    throw new ORPCError('BAD_REQUEST', {
      message: done.refused.length
        ? done.refused.map((page) => `${page.name ?? page.pageId}: ${page.reason}`).join('; ')
        : NO_PAGES,
    });

  return done;
};

type Subscribed = Awaited<ReturnType<typeof subscribePages>>['accounts'];

/** Stores the subscribed accounts on the connection, each with its history queued to load. */
const savePages = (
  tx: Tx,
  member: Pick<PluginMember, 'orgId' | 'userId'>,
  connectionId: string,
  accounts: Subscribed,
  channelId?: string,
) =>
  inOrder(accounts, async (account) => {
    const saved = await saveAccount(tx, member, { ...account, connectionId }, channelId);

    await queueMetaBackfill(tx, member.orgId, saved.id, `meta-backfill:${saved.id}`);

    return saved;
  });

/** The pages a Facebook connection may connect, for a member to pick from; never their tokens. */
const pages = readsWithCore(
  PERMISSIONS.integrationManage,
  z.object({ connectionId: z.string().min(1) }),
  (member, input) => connectionPages(member.orgId, input.connectionId),
)
  .route({
    summary:
      'List the Facebook pages a connection may connect, with their linked Instagram accounts, to pick from',
  })
  .output(
    z.object({
      data: z.array(
        z.object({ id: z.string(), name: z.string(), instagram: z.string().nullable() }),
      ),
    }),
  )
  .handler(({ context: { fromCore } }) => ({
    data: [
      ...fromCore.pages.map((page) => ({
        id: page.id,
        name: page.name,
        instagram: page.instagram_business_account?.username ?? null,
      })),
      ...fromCore.refused.map((page) => ({
        id: page.pageId,
        name: page.name ?? page.pageId,
        instagram: null,
      })),
    ],
  }));

/**
 * Connects the connection's pages (`subscribePages`): those in `pageIds`, or every one. The relay
 * routes stay locked until the webhook keys commit. Each account records the connection, whose
 * app checks its webhooks. Pages connected before are refreshed and linked to it. Started from a
 * channel, the member picks the pages, and only they join it.
 */
const connect = writesWithCore(
  PERMISSIONS.integrationManage,
  z
    .object({
      connectionId: z.string().min(1),
      pageIds: z.array(z.string().min(1)).min(1).max(200).optional(),
      ...Into,
    })
    .refine((input) => !input.channelId || input.pageIds, {
      message: 'Pick the pages that join the channel',
      path: ['pageIds'],
    }),
  async (member, input) => {
    await checkInto(member, input.channelId);

    return pickedPages(member.orgId, input.connectionId, input.pageIds);
  },
)
  .route({
    summary:
      'Connect the Facebook pages you pick, or every page a connection may use, with their linked Instagram accounts, optionally to a channel; pages Meta refuses come back in refused',
  })
  .output(
    z.object({
      accounts: z.array(Account),
      refused: z.array(
        z.object({ pageId: z.string(), name: z.string().nullable(), reason: z.string() }),
      ),
    }),
  )
  .handler(async ({ input, context: { tx, member, afterCommit, fromCore } }) => {
    afterCommit(() => reportSoon(member.orgId));
    const { accounts, refused } = await subscribePages(tx, member.orgId, fromCore);

    return {
      accounts: await savePages(tx, member, input.connectionId, accounts, input.channelId),
      refused,
    };
  });

export const metaConnectProcedures = { connections, pages, connect };

const Changed = z.object({ key: z.string(), connectionId: z.string(), change: z.string() });

/** What turns a connection's accounts off: core removed the connection, or turned it off. */
const STOPPED: Record<string, string> = {
  removed: 'was removed',
  disabled: 'was turned off',
};

/** What connects a connection's pages: a member signed in, signed in again, or turned it on. */
const STARTED = new Set(['connected', 'active']);

/**
 * Connects the pages of a connection a member signed in to, as that member, so they reach the
 * inbox without a second step. Core or Meta refusing is logged and leaves the pages for a member
 * to connect from Frontline.
 */
const connectSignedIn = async (orgId: string, connectionId: string, userId: string) => {
  try {
    const picked = await pickedPages(orgId, connectionId);

    const saved = await withOrg(orgId, async (tx) => {
      const { accounts } = await subscribePages(tx, orgId, picked);

      return savePages(tx, { orgId, userId }, connectionId, accounts);
    });

    reportSoon(orgId);

    return saved.length;
  } catch (error) {
    if (!(error instanceof ORPCError)) throw error;

    logger.info({ orgId, connectionId, reason: error.message }, 'Facebook pages not connected');

    return 0;
  }
};

/** Stops the connection's pages and Instagram accounts. Resolves to how many stopped. */
const stopConnection = async (orgId: string, connectionId: string, stopped: string) => {
  const rows = await withOrg(orgId, async (tx) => {
    const found = await tx
      .select()
      .from(integrationAccounts)
      .where(and(connectedAccount, eq(integrationAccounts.connectionId, connectionId)))
      .orderBy(integrationAccounts.id)
      .for('update');

    if (found.length)
      await removeWebhookKeys(
        tx,
        orgId,
        found.map((row) => row.id),
      );

    return found;
  });

  await Promise.all(
    rows.map(async (row) => {
      await recordCheck(
        row,
        `Its Facebook connection in erxes ${stopped}: connect it again through erxes's Facebook connection`,
      );
      await withOrg(orgId, async (tx) => providerOf(row.provider).disconnect?.(tx, row));
    }),
  );

  return rows.length;
};

/**
 * Follows core's `core.integration.changed` for a Facebook connection: its app is read again on
 * next use. A member signing in, again, or turning it on connects its pages
 * (`connectSignedIn`). Once removed or turned off, its pages and Instagram accounts stop: their
 * webhook keys go, meta-relay stops routing them here, and they show broken until it is
 * connected again.
 */
export const followConnection = async ({ organizationId: orgId, data }: DeliveredEvent) => {
  const changed = Changed.safeParse(data.payload);

  if (!changed.success || changed.data.key !== FACEBOOK) return { connected: 0, stopped: 0 };

  const { connectionId, change } = changed.data;

  forgetConnection(connectionId);

  const stopped = STOPPED[change];

  if (stopped) return { connected: 0, stopped: await stopConnection(orgId, connectionId, stopped) };

  if (STARTED.has(change) && data.actorType === 'user' && data.actorId)
    return { connected: await connectSignedIn(orgId, connectionId, data.actorId), stopped: 0 };

  return { connected: 0, stopped: 0 };
};

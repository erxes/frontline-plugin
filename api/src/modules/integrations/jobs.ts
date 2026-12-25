import type { PluginJobDelivery } from '@erxes/core-contract';
import { and, eq, lt, isNull } from 'drizzle-orm';
import pLimit from 'p-limit';
import { z } from 'zod';
import { withOrg } from '#/db/client.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { whatsappSignups, whatsappParts } from '#/db/whatsapp.ts';
import { metaReferrals } from '#/db/meta.ts';
import { logger } from '#/logger.ts';
import { checkAccount, failedSync } from './accounts.ts';
import { reportIntegrations } from './catalog.ts';
import { deliverInbound } from './inbound.ts';
import type { AccountRow } from './provider.ts';
import { providerOf } from './providers/index.ts';
import { queueMetaBackfill } from './providers/metaFiles.ts';
import { retryState } from './health.ts';
import { pullInbox } from './providers/mailSync.ts';

const accountsOf = (orgId: string, provider?: 'mail') =>
  withOrg(orgId, (tx) =>
    tx
      .select()
      .from(integrationAccounts)
      .where(
        and(connectedAccount, provider ? eq(integrationAccounts.provider, provider) : undefined),
      ),
  );

/** How many of an organisation's accounts are read or checked at once. */
const ACCOUNTS_AT_ONCE = 4;

/** Runs `step` on each account, `ACCOUNTS_AT_ONCE` at a time. */
const eachAccount = async (rows: AccountRow[], step: (row: AccountRow) => Promise<unknown>) => {
  const limit = pLimit(ACCOUNTS_AT_ONCE);

  await Promise.all(rows.map((row) => limit(() => step(row))));
};

/** An IMAP pull alone can advance the cursor, but only a full check can repair a mailbox. */
const sync = async (row: AccountRow) => {
  if (row.status === 'broken' || retryState(row.syncState)?.failedRuns) return checkAccount(row);

  return pullInbox(row).catch((error: unknown) => {
    logger.error({ err: error, accountId: row.id }, 'mail sync failed');

    return failedSync(row);
  });
};

export const syncMail = async (job: PluginJobDelivery) => {
  await eachAccount(await accountsOf(job.orgId, 'mail'), (row) =>
    sync(row).catch((error: unknown) => {
      logger.error({ err: error, accountId: row.id }, 'failed mail sync not recorded');
    }),
  );
};

const History = z.object({ accountId: z.string(), since: z.coerce.date() });

/**
 * Loads what reached a repaired account from `since` on, as the provider keeps it, for the
 * messages its webhook missed: each joins its conversation at the time it was sent, and one the
 * inbox has adds nothing. An account gone since, or a provider that keeps none, loads nothing.
 */
export const loadHistory = async (job: PluginJobDelivery) => {
  const { accountId, since } = History.parse(job.payload);

  const [row] = await withOrg(job.orgId, (tx) =>
    tx
      .select()
      .from(integrationAccounts)
      .where(and(connectedAccount, eq(integrationAccounts.id, accountId))),
  );

  const history = row && providerOf(row.provider).open(row).history;

  if (!row || !history) return;

  await deliverInbound(row, await history(since));
};

/**
 * Asks each provider whether the organisation's accounts still work, once a day, then tells core
 * where each integration stands.
 */
export const checkAccounts = async (job: PluginJobDelivery) => {
  await withOrg(job.orgId, (tx) =>
    tx.delete(metaReferrals).where(lt(metaReferrals.openedAt, new Date(Date.now() - 86_400_000))),
  );
  await withOrg(job.orgId, async (tx) => {
    await tx.delete(whatsappSignups).where(lt(whatsappSignups.expiresAt, new Date()));
    await tx
      .delete(whatsappParts)
      .where(
        and(
          isNull(whatsappParts.messageId),
          lt(whatsappParts.createdAt, new Date(Date.now() - 86400000)),
        ),
      );
  });
  const rows = await accountsOf(job.orgId);

  await eachAccount(rows, checkAccount);

  // Copy any historical Meta CDN attachments that are still uncopied on healthy pages.
  const day = new Date().toISOString().slice(0, 10);
  const checked = await accountsOf(job.orgId);

  await withOrg(job.orgId, async (tx) => {
    for (const row of checked)
      if (row.status === 'healthy' && (row.provider === 'facebook' || row.provider === 'instagram'))
        await queueMetaBackfill(tx, job.orgId, row.id, `meta-backfill:${row.id}:${day}`);
  });
  await reportIntegrations(job.orgId);
};

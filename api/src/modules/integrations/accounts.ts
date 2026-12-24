import { ORPCError } from '@orpc/server';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { enqueueJob } from '@erxes/plugin-sdk';
import { JOBS } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { withOrg } from '#/db/client.ts';
import { callOperators } from '#/db/calls.ts';
import { connectedAccount, integrationAccounts, PROVIDERS } from '#/db/integrations.ts';
import { logger } from '#/logger.ts';
import { reads, writes, writesWithCore } from '#/orpc.ts';
import { MAIL_REPAIR } from './providers/mail.ts';
import { pullInbox } from './providers/mailSync.ts';
import { signalLines } from './providers/call/lines.ts';
import { holdMetaRoutes } from './providers/metaRelay.ts';
import { recordCheck, retryState } from './health.ts';
import { AccountRefused, type AccountRow } from './provider.ts';
import { providerOf } from './providers/index.ts';
import {
  Account,
  accountColumns,
  accountRow,
  metaKey,
  removeWebhookKeys,
  webhookKeyOf,
} from './store.ts';
import { reportSoon } from './catalog.ts';

/** Keep the last delivered UID and retry after 2, 4, 8, ... minutes, up to an hour. */
export const failedSync = (row: AccountRow) => {
  const failedRuns = (retryState(row.syncState)?.failedRuns ?? 0) + 1;
  const retryAt = Date.now() + Math.min(60, 2 ** failedRuns) * 60_000;

  return recordCheck(row, MAIL_REPAIR, { failedRuns, retryAt });
};

/**
 * Asks the provider whether `row` still works and records the answer, after pointing its events
 * at frontline again when `repair` names the account's webhook key.
 */
export const checkAccount = async (row: AccountRow, repair?: { webhookKey: string | null }) => {
  const phone = row.provider === 'call' || row.provider === 'callpro';
  const retry = retryState(row.syncState);

  if (!repair && (phone || row.provider === 'mail') && (retry?.retryAt ?? 0) > Date.now()) return;

  const error = await Promise.resolve()
    .then(async () => {
      const provider = providerOf(row.provider).open(row);

      if (repair) await provider.repair(repair.webhookKey);

      const refused = await provider.check();

      if (!refused && row.provider === 'mail' && (repair || row.status === 'broken' || retry))
        await pullInbox(row);

      return refused;
    })
    .catch((failure: unknown) => {
      logger.warn({ err: failure, accountId: row.id }, 'account check failed');

      return failure instanceof AccountRefused
        ? failure.message
        : 'Check the account settings and reconnect.';
    });

  if (row.provider === 'mail') return error ? failedSync(row) : recordCheck(row, null, null);

  if (phone) {
    // The automatic check runs daily. An explicit repair always checks the new route immediately.
    const failedRuns = (retry?.failedRuns ?? 0) + 1;
    const retryAt = Date.now() + Math.min(7, 2 ** (failedRuns - 1)) * 86_400_000;

    return recordCheck(
      row,
      error
        ? 'Check the phone settings and webhook, then reconnect the line and verify calls.'
        : null,
      error ? { failedRuns, retryAt } : null,
    );
  }

  return recordCheck(row, error);
};

/**
 * The organisation's connected accounts, one provider's or all, by provider then name, and
 * whether the caller may connect and change them.
 */
const list = reads(PERMISSIONS.integrationView)
  .route({
    summary:
      "List your organization's connected accounts, all or one provider's, and if you may manage them",
  })
  .input(z.object({ provider: z.enum(PROVIDERS).optional() }))
  .output(z.object({ accounts: z.array(Account), canManage: z.boolean() }))
  .handler(async ({ input, context: { tx, member } }) => {
    const accounts = await tx
      .select(accountColumns)
      .from(integrationAccounts)
      .where(
        and(
          connectedAccount,
          input.provider ? eq(integrationAccounts.provider, input.provider) : undefined,
        ),
      )
      .orderBy(integrationAccounts.provider, integrationAccounts.name, integrationAccounts.id);

    return { accounts, canManage: member.can(PERMISSIONS.integrationManage) };
  });

/** How far back a repair loads what the account's webhook missed. */
const HISTORY_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Repair, as the old plugin had it: points the provider's events at frontline again (Meta's page
 * subscription and relay route, Telegram's webhook), then asks whether the account works and
 * marks it healthy or broken. The provider is asked before any transaction opens, so a slow one
 * holds no connection. A healthy account then loads what it missed (`loadHistory`) in a job.
 */
const repair = writesWithCore(
  PERMISSIONS.integrationManage,
  z.object({ id: z.string() }),
  async (member, input) => {
    const [row, webhookKey] = await withOrg(member.orgId, async (tx) => {
      const account = await accountRow(tx, input.id);

      return [account, await webhookKeyOf(tx, account)] as const;
    });

    return checkAccount(row, { webhookKey });
  },
)
  .route({
    summary:
      "Repair a connected account: point the provider's webhooks back here, mark it healthy or broken, and load the last two weeks' messages it missed",
  })
  .output(Account)
  .handler(async ({ context: { tx, member, fromCore } }) => {
    if (!fromCore) throw new ORPCError('NOT_FOUND', { message: 'No such integration account' });

    if (
      fromCore.status === 'healthy' &&
      (fromCore.provider === 'facebook' || fromCore.provider === 'instagram')
    )
      await enqueueJob(tx, {
        orgId: member.orgId,
        name: JOBS.history.name,
        payload: { accountId: fromCore.id, since: new Date(Date.now() - HISTORY_MS).toISOString() },
        dedupeKey: `history:${fromCore.id}:${fromCore.checkedAt?.toISOString() ?? ''}`,
      });

    return fromCore;
  });

/** Claim cleanup under the same locks as connect. A failure rolls back the claim for retry. */
const disconnect = async (row: AccountRow) => {
  const stop = providerOf(row.provider).disconnect;

  if (!stop) return;

  try {
    await withOrg(row.orgId, async (tx) => {
      if (row.provider === 'facebook' || row.provider === 'instagram')
        await holdMetaRoutes(tx, [metaKey(row.provider, row.externalId)]);

      const [claimed] = await tx
        .update(integrationAccounts)
        .set({ syncState: {} })
        .where(
          and(
            eq(integrationAccounts.id, row.id),
            eq(integrationAccounts.status, 'disconnected'),
            sql`${integrationAccounts.syncState} ? 'cleanup'`,
          ),
        )
        .returning({ id: integrationAccounts.id });

      if (claimed) await stop(tx, row);
    });
  } catch (error) {
    logger.warn({ err: error, accountId: row.id, provider: row.provider }, 'disconnect failed');
  }
};

/** Revoke access first. A repeated removal retries unfinished relay work without credentials. */
const remove = writes(PERMISSIONS.integrationManage)
  .route({
    summary: 'Disconnect accounts: delete their keys and stop the provider sending their events',
  })
  .input(z.object({ ids: z.array(z.string()).min(1).max(100) }))
  .output(z.object({ ids: z.array(z.string()) }))
  .handler(async ({ input, context: { tx, member, afterCommit } }) => {
    const rows = await tx
      .select()
      .from(integrationAccounts)
      .where(inArray(integrationAccounts.id, input.ids))
      .orderBy(integrationAccounts.id)
      .for('update');

    if (rows.length !== new Set(input.ids).size)
      throw new ORPCError('NOT_FOUND', { message: 'No such integration account' });

    const active = rows.filter((row) => row.status !== 'disconnected');

    for (const row of rows)
      if (row.status !== 'disconnected' || (row.syncState.cleanup && row.provider !== 'telegram'))
        afterCommit(() => disconnect(row));

    const ids = rows.map((row) => row.id);

    if (!active.length) return { ids };

    const activeIds = active.map((row) => row.id);
    await removeWebhookKeys(tx, member.orgId, activeIds);

    await tx
      .update(callOperators)
      .set({ sipSecret: null, status: 'unavailable' })
      .where(inArray(callOperators.accountId, activeIds));

    if (active.some((row) => row.provider === 'call' || row.provider === 'callpro'))
      await signalLines(tx, member.orgId);

    await tx
      .update(integrationAccounts)
      .set({
        status: 'disconnected',
        secret: '',
        connectionId: null,
        syncState: sql`case when ${integrationAccounts.provider} in ('call','telegram','facebook','instagram','whatsapp')
          then '{"cleanup":true}'::jsonb else '{}'::jsonb end`,
        error: null,
        checkedAt: null,
      })
      .where(inArray(integrationAccounts.id, activeIds));

    afterCommit(() => reportSoon(member.orgId));

    return { ids };
  });

export const accountProcedures = { list, repair, remove };

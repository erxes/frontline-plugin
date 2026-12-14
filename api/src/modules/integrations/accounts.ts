import { ORPCError } from '@orpc/server';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { enqueueJob } from '@erxes/plugin-sdk';
import { INTEGRATION_BROKEN, JOBS } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { withOrg } from '#/db/client.ts';
import { callOperators } from '#/db/calls.ts';
import {
  connectedAccount,
  currentConnection,
  integrationAccounts,
  PROVIDERS,
} from '#/db/integrations.ts';
import { logger } from '#/logger.ts';
import { reads, writes, writesWithCore } from '#/orpc.ts';
import { MAIL_REPAIR, retryState } from './providers/mailSync.ts';
import { signalLines } from './providers/call/lines.ts';
import { notifyMembers } from '../notify.ts';
import { AccountRefused, type AccountRow } from './provider.ts';
import { providerOf } from './providers/index.ts';
import { Account, accountColumns, accountRow, removeWebhookKeys, webhookKeyOf } from './store.ts';
import { integrationPage, reportSoon } from './catalog.ts';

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

      return provider.check();
    })
    .catch((failure: unknown) => {
      logger.warn({ err: failure, accountId: row.id }, 'account check failed');

      return failure instanceof AccountRefused
        ? failure.message
        : 'Check the account settings and reconnect.';
    });

  if (error && row.provider === 'mail') return recordCheck(row, MAIL_REPAIR);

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
 * Records in its own transaction whether `row` works: healthy, or broken with `error`. Whoever
 * connected an account that just broke hears of it once: the row stays locked while it changes,
 * so of two replies that find the token refused at once, only the first tells.
 */
export const recordCheck = async (
  row: AccountRow,
  error: string | null,
  retry?: { failedRuns: number; retryAt: number } | null,
) => {
  const { checked, wasHealthy } = await withOrg(row.orgId, async (tx) => {
    const [locked] = await tx
      .select({ status: integrationAccounts.status })
      .from(integrationAccounts)
      .where(currentConnection(row))
      .for('update');

    const [updated] = await tx
      .update(integrationAccounts)
      .set({
        status: error ? 'broken' : 'healthy',
        error,
        checkedAt: sql`now()`,
        syncState:
          retry === null
            ? sql`${integrationAccounts.syncState} - 'failedRuns' - 'retryAt'`
            : retry &&
              sql`(${integrationAccounts.syncState} - 'failure') || ${JSON.stringify(retry)}::jsonb`,
      })
      .where(currentConnection(row))
      .returning(accountColumns);

    return { checked: updated, wasHealthy: locked?.status === 'healthy' };
  });

  if (!checked) return;

  reportSoon(row.orgId);

  if (error && wasHealthy)
    await notifyMembers(row.orgId, {
      kind: INTEGRATION_BROKEN,
      title: 'An integration stopped working',
      body: `${row.name}: ${error}`,
      link: integrationPage(row.provider),
      userIds: [row.createdBy],
      dedupeKey: `integration-broken:${row.id}:${checked.checkedAt?.toISOString() ?? ''}`,
    });

  return checked;
};

/**
 * Marks `row` broken when `error` is the provider refusing its token, or wraps one, as a reply
 * the provider took part of does. A failure to record it is logged, so `error` stays the one the
 * caller sees.
 */
export const markRefused = async (row: AccountRow, error: unknown) => {
  const refused =
    error instanceof Error && error.cause instanceof AccountRefused ? error.cause : error;

  if (!(refused instanceof AccountRefused)) return;

  await recordCheck(row, refused.message).catch((failure: unknown) => {
    logger.error({ err: failure, accountId: row.id }, 'refused account not marked broken');
  });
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

/**
 * Disconnects the accounts: their keys go, then the provider stops sending their events. A
 * provider failure is logged. The account stays for history with no usable credentials.
 */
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

    if (!active.length) return { ids: rows.map((row) => row.id) };

    for (const row of active)
      afterCommit(async () => {
        try {
          await providerOf(row.provider).open(row).disconnect();
        } catch (error) {
          logger.warn(
            { err: error, accountId: row.id, provider: row.provider },
            'disconnect failed',
          );
        }
      });

    await removeWebhookKeys(tx, member.orgId, input.ids);

    await tx
      .update(callOperators)
      .set({ sipSecret: null, status: 'unavailable' })
      .where(inArray(callOperators.accountId, input.ids));

    if (active.some((row) => row.provider === 'call' || row.provider === 'callpro'))
      await signalLines(tx, member.orgId);

    const removed = await tx
      .update(integrationAccounts)
      .set({
        status: 'disconnected',
        secret: '',
        connectionId: null,
        syncState: {},
        error: null,
        checkedAt: null,
      })
      .where(inArray(integrationAccounts.id, input.ids))
      .returning({ id: integrationAccounts.id });

    afterCommit(() => reportSoon(member.orgId));

    return { ids: removed.map((row) => row.id) };
  });

export const accountProcedures = { list, repair, remove };

import { sql } from 'drizzle-orm';
import { INTEGRATION_BROKEN } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { currentConnection, integrationAccounts } from '#/db/integrations.ts';
import { logger } from '#/logger.ts';
import { notifyMembers } from '../notify.ts';
import { AccountRefused, type AccountRow } from './provider.ts';
import { accountColumns } from './store.ts';
import { integrationPage, reportSoon } from './catalog.ts';
import { z } from 'zod';

export const retryState = (state: unknown) =>
  z
    .object({ failedRuns: z.number().int().nonnegative(), retryAt: z.number().optional() })
    .safeParse(state).data;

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
      .select(accountColumns)
      .from(integrationAccounts)
      .where(currentConnection(row))
      .for('update');

    // A check that began before a new failure cannot clear it.
    if (
      row.provider === 'mail' &&
      !error &&
      locked &&
      (locked.status !== row.status ||
        retryState(locked.syncState)?.failedRuns !== retryState(row.syncState)?.failedRuns)
    )
      return { checked: locked, wasHealthy: false };

    const [updated] = await tx
      .update(integrationAccounts)
      .set({
        status: error ? 'broken' : 'healthy',
        error,
        checkedAt: sql`now()`,
        syncState:
          retry === null
            ? sql`${integrationAccounts.syncState} - 'failure' - 'failedRuns' - 'retryAt'`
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

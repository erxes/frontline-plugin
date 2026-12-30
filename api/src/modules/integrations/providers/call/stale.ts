import { and, eq, sql } from 'drizzle-orm';
import { withOrg } from '#/db/client.ts';
import { calls, callLegs } from '#/db/calls.ts';
import { signalCalls } from './record.ts';

export const stale = and(
  eq(calls.status, 'ringing'),
  sql`${calls.startedAt}<now()-interval '1 hour' and not exists(select 1 from ${callLegs} where ${callLegs.callId}=${calls.id})`,
);

export const closeStale = (orgId: string) =>
  withOrg(orgId, async (tx) => {
    const result = await tx
      .update(calls)
      .set({ status: 'missed', endedAt: calls.startedAt })
      .where(stale);

    if (result.rowCount) await signalCalls(tx, orgId);

    return result.rowCount;
  });

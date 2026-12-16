import type { PluginJobDelivery } from '@erxes/core-contract';
import { enqueueJob } from '@erxes/plugin-sdk';
import { z } from 'zod';
import { JOBS } from '#/core.ts';
import { and, eq, sql, gte, lte } from 'drizzle-orm';
import { withOrg, type Tx } from '#/db/client.ts';
import { calls, callLegs } from '#/db/calls.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import type { AccountRow } from '../../provider.ts';
import { Cdr, pbxTime, isForward, extensionsOf, callOfLegs, forwardedExtensionOf } from './cdr.ts';
import {
  operatorOf,
  type NewCall,
  fileByQueue,
  openCall,
  updateCall,
  queueRecording,
} from './record.ts';

// Match only a unique Dial on this account. Concurrent callers can ring the same extension.
export const forwardParent = async (tx: Tx, accountId: string, cdr: Cdr, startedAt: Date) => {
  const extension = forwardedExtensionOf(cdr);

  if (!extension) return;

  const candidates = await tx
    .selectDistinct({ id: calls.id })
    .from(calls)
    .innerJoin(callLegs, eq(callLegs.callId, calls.id))
    .where(
      and(
        eq(calls.accountId, accountId),
        eq(calls.direction, 'incoming'),
        gte(calls.startedAt, new Date(startedAt.getTime() - 3600000)),
        lte(calls.startedAt, new Date(startedAt.getTime() + 2000)),
        sql`${callLegs.cdr}->>'lastapp'='Dial' and ${callLegs.cdr}->>'action_type' not like 'FOLLOWME%'
          and ${extension} in (${callLegs.cdr}->>'dst',${callLegs.cdr}->>'dstchannel_ext')
          and case when pg_input_is_valid(${callLegs.cdr}->>'start','timestamp') and pg_input_is_valid(${cdr.start}::text,'timestamp')
            then abs(extract(epoch from ((${callLegs.cdr}->>'start')::timestamp - ${cdr.start}::timestamp))) <= 2
            else false end`,
      ),
    )
    .limit(2);

  return candidates.length === 1 ? candidates[0]?.id : undefined;
};

const attach = async (row: AccountRow, callId: string, cdr: Cdr, timeZone: string) => {
  await updateCall(row, callId, async (tx, call) => {
    await tx
      .insert(callLegs)
      .values({ orgId: row.orgId, callId, legId: cdr.AcctId, cdr })
      .onConflictDoNothing();

    const changed = await foldCall(tx, row, call, timeZone);

    if ((changed.status === 'answered' || changed.status === 'voicemail') && !call.recording)
      await queueRecording(tx, row.orgId, callId);

    return changed;
  });
};

const Pending = z.object({ accountId: z.string(), cdr: Cdr, timeZone: z.string() });

export const retryForward = async (job: PluginJobDelivery) => {
  const { accountId, cdr, timeZone } = Pending.parse(job.payload);

  const [row] = await withOrg(job.orgId, (tx) =>
    tx
      .select()
      .from(integrationAccounts)
      .where(and(connectedAccount, eq(integrationAccounts.id, accountId))),
  );

  if (!row) return;
  const start = pbxTime(cdr.start, timeZone);

  const parent =
    start && (await withOrg(job.orgId, (tx) => forwardParent(tx, accountId, cdr, start)));

  if (!parent) throw new Error('No unique Dial leg for forwarded call');
  await attach(row, parent, cdr, timeZone);
};

/**
 * Adds one CDR leg to its call, opening the call when it is the first word of it. The call's
 * status, operator, times and recording are read again from all its legs, so legs may come in
 * any order and a repeated one adds nothing.
 */
export const recordCdr = async (row: AccountRow, cdr: Cdr, init: NewCall, timeZone: string) => {
  if (isForward(cdr) && !cdr.linkedid && !cdr.session) {
    const parent = await withOrg(row.orgId, (tx) => forwardParent(tx, row.id, cdr, init.startedAt));

    if (parent) await attach(row, parent, cdr, timeZone);
    else
      await withOrg(row.orgId, (tx) =>
        enqueueJob(tx, {
          orgId: row.orgId,
          name: JOBS.forward.name,
          payload: { accountId: row.id, cdr, timeZone },
          dedupeKey: `forward:${row.id}:${cdr.AcctId}`,
        }),
      );

    return;
  }

  const callId = await openCall(row, init);

  if (callId) await attach(row, callId, cdr, timeZone);
};

export const foldCall = async (
  tx: Tx,
  row: AccountRow,
  call: typeof calls.$inferSelect,
  timeZone: string,
) => {
  const legs = (
    await tx.select({ cdr: callLegs.cdr }).from(callLegs).where(eq(callLegs.callId, call.id))
  ).map((leg) => Cdr.parse(leg.cdr));

  const { answered, startedAt, queue, recordingFile, ...result } = callOfLegs(legs, timeZone);
  const operator = answered && (await operatorOf(tx, row.id, extensionsOf(answered)));

  return {
    ...result,
    startedAt: startedAt && startedAt < call.startedAt ? startedAt : call.startedAt,
    queue: await fileByQueue(tx, row, call, queue, operator?.accountId),
    extension:
      operator?.extension ??
      (answered && (forwardedExtensionOf(answered) || answered.dstanswer)) ??
      null,
    answeredBy: operator?.userId ?? null,
    recordingFile: call.recording ? null : (recordingFile ?? call.recordingFile),
  };
};

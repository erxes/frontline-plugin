import pLimit from 'p-limit';
import { parseArgs } from 'node:util';
import { and, count, eq, sql } from 'drizzle-orm';
import { pool, withOrg, type Tx } from '#/db/client.ts';
import { calls, callLegs } from '#/db/calls.ts';
import { messages, conversations, customerLinks } from '#/db/inbox.ts';
import { integrationAccounts } from '#/db/integrations.ts';
import { Cdr } from '#/modules/integrations/providers/call/cdr.ts';
import { forwardParent, foldCall } from '#/modules/integrations/providers/call/recordCdr.ts';
import { closeStale, stale } from '#/modules/integrations/providers/call/stale.ts';
import { signalCalls } from '#/modules/integrations/providers/call/record.ts';
import { z } from 'zod';

const { values } = parseArgs({
  options: { org: { type: 'string' }, apply: { type: 'boolean', default: false } },
});

const orgId = z.string().min(1).parse(values.org);

const merge = async (
  tx: Tx,
  split: typeof calls.$inferSelect,
  parent: typeof calls.$inferSelect,
  account: typeof integrationAccounts.$inferSelect,
) => {
  await tx.update(callLegs).set({ callId: parent.id }).where(eq(callLegs.callId, split.id));
  const { timeZone } = z.object({ timeZone: z.string() }).parse(account.config);
  const changes = await foldCall(tx, account, parent, timeZone);
  await tx
    .update(calls)
    .set({
      ...changes,
      recording: parent.recording ?? split.recording,
      recordingFile:
        parent.recording || split.recording ? null : (changes.recordingFile ?? split.recordingFile),
    })
    .where(eq(calls.id, parent.id));

  if (parent.recording && split.recording) {
    await tx.insert(messages).values({
      orgId,
      conversationId: parent.conversationId,
      internal: true,
      attachments: [split.recording],
    });
  }

  await tx.delete(calls).where(eq(calls.id, split.id));

  const [other] = await tx
    .select({ id: calls.id })
    .from(calls)
    .where(eq(calls.conversationId, split.conversationId))
    .limit(1);

  if (!other) {
    await tx
      .update(messages)
      .set({ conversationId: parent.conversationId })
      .where(and(eq(messages.conversationId, split.conversationId), eq(messages.internal, true)));
    await tx.delete(conversations).where(eq(conversations.id, split.conversationId));
  }

  await tx
    .delete(customerLinks)
    .where(
      and(
        eq(customerLinks.source, 'phone'),
        eq(customerLinks.customerId, split.customerId),
        eq(customerLinks.externalId, split.customerPhone),
        sql`not exists(select 1 from ${conversations} where ${conversations.customerId}=${split.customerId}) and not exists(select 1 from ${calls} where ${calls.customerId}=${split.customerId})`,
      ),
    );
};

const repair = () =>
  withOrg(orgId, async (tx) => {
    const [ringing] = await tx.select({ n: count() }).from(calls).where(stale);

    const splits = await tx
      .select({ split: calls, cdr: callLegs.cdr, account: integrationAccounts })
      .from(calls)
      .innerJoin(callLegs, eq(callLegs.callId, calls.id))
      .innerJoin(integrationAccounts, eq(integrationAccounts.id, calls.accountId))
      .where(
        and(
          eq(integrationAccounts.provider, 'call'),
          sql`${callLegs.cdr}->>'action_type' like 'FOLLOWME%' and (select count(*) from frontline_call_legs l where l.call_id=${calls.id})=1`,
        ),
      )
      .orderBy(calls.startedAt);

    let matched = 0;

    // Two forwards can share a parent. Fold the second after moving the first.
    const serial = pLimit(1);
    await Promise.all(
      splits.map(({ split, cdr, account }) =>
        serial(async () => {
          const id = await forwardParent(tx, account.id, Cdr.parse(cdr), split.startedAt);

          if (!id) return;

          const query = tx.select().from(calls).where(eq(calls.id, id));
          const [parent] = await (values.apply ? query.for('update') : query);

          if (!parent) return;

          matched++;

          if (values.apply) await merge(tx, split, parent, account);
        }),
      ),
    );

    if (values.apply && matched) await signalCalls(tx, orgId);

    return { matched, skipped: splits.length - matched, ringing: ringing?.n ?? 0 };
  });

try {
  const counts = await repair();

  if (values.apply) await closeStale(orgId);
  process.stdout.write(JSON.stringify(counts) + '\n');
} finally {
  await pool.end();
}

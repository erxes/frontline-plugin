import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { core, refusedByCore } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { calls, UNREACHED } from '#/db/calls.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { logger } from '#/logger.ts';
import { reachedSince } from './callbacks.ts';

/** The line's missed-call text, or empty when it sends none. */
const textOf = sql<string>`coalesce(${integrationAccounts.config} ->> 'missedText', '')`;

const texted = alias(calls, 'texted');

/** Whether the number got a missed-call text in the last day. */
const textedToday = sql`exists (
  select 1 from ${calls} as ${texted} where ${texted.customerPhone} = ${calls.customerPhone}
    and ${texted.textedAt} > now() - interval '1 day'
)`;

/**
 * Texts the callers nobody reached, on lines with a missed-call text: once a call has ended a
 * minute ago, so its last CDR is in, and within the hour. A number gets at most one a day, and
 * none once someone talked to it. A call is marked before its text goes, so a text goes at most
 * once: core refusing it is logged, and only a failure to reach core is tried again next run.
 */
export const sendMissedTexts = async (orgId: string) => {
  const due = await withOrg(orgId, async (tx) => {
    const rows = await tx
      .selectDistinctOn([calls.customerPhone], {
        id: calls.id,
        phone: calls.customerPhone,
        text: textOf,
      })
      .from(calls)
      .innerJoin(
        integrationAccounts,
        and(connectedAccount, eq(integrationAccounts.id, calls.accountId)),
      )
      .where(
        and(
          eq(calls.direction, 'incoming'),
          inArray(calls.status, [...UNREACHED]),
          isNull(calls.textedAt),
          sql`${calls.endedAt} between now() - interval '1 hour' and now() - interval '1 minute'`,
          sql`${textOf} <> ''`,
          sql`not ${reachedSince}`,
          sql`not ${textedToday}`,
        ),
      )
      .orderBy(calls.customerPhone, desc(calls.startedAt));

    if (rows.length === 0) return [];

    // Another run that marked a call first sends its text.
    const marked = await tx
      .update(calls)
      .set({ textedAt: new Date() })
      .where(
        and(
          isNull(calls.textedAt),
          inArray(
            calls.id,
            rows.map((row) => row.id),
          ),
        ),
      )
      .returning({ id: calls.id });

    const ours = new Set(marked.map((row) => row.id));

    return rows.filter((row) => ours.has(row.id));
  });

  await Promise.all(
    due.map(async ({ id, phone, text }) => {
      try {
        await core.forOrg(orgId).sms.send({ to: [phone], text });
      } catch (error) {
        logger.warn({ err: error, orgId, callId: id }, 'a missed-call text did not go');

        if (!refusedByCore(error))
          await withOrg(orgId, (tx) =>
            tx.update(calls).set({ textedAt: null }).where(eq(calls.id, id)),
          );
      }
    }),
  );
};

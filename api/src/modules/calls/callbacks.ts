import { compileFilter } from '@erxes/plugin-sdk/filter';
import { ORPCError } from '@orpc/server';
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias, type PgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { CALLBACK_DONE, CALLBACK_OUTCOMES, callQueues, calls, UNREACHED } from '#/db/calls.ts';
import { integrationAccounts } from '#/db/integrations.ts';
import { conversations } from '#/db/inbox.ts';
import { reads, writes } from '#/orpc.ts';
import { conversationSeenBy } from '../inbox/shownIn.ts';
import { signalCalls } from '../integrations/providers/call/record.ts';
import { FilterInput, likeText } from '../filter.ts';
import { decodeCursor, encodeCursor, firstPageCount, PageInput, PageOutput } from '../paging.ts';
import { Call, CALL_FILTER, callFields, callRows } from './calls.ts';

const later = alias(calls, 'later');
const answered = alias(calls, 'answered');

const unreached = (row: { direction: PgColumn; status: PgColumn }) =>
  and(eq(row.direction, 'incoming'), inArray(row.status, [...UNREACHED]));

/** Whether a call with the same number came after `calls` and someone talked on it. */
export const reachedSince = sql`exists (
  select 1 from ${calls} as ${later} where ${later.customerPhone} = ${calls.customerPhone}
    and ${later.startedAt} > ${calls.startedAt} and ${later.status} = 'answered'
)`;

/** Whether the same number rang unanswered again after `calls`, so `calls` isn't its latest. */
const missedSince = sql`exists (
  select 1 from ${calls} as ${later} where ${later.customerPhone} = ${calls.customerPhone}
    and ${later.startedAt} > ${calls.startedAt} and ${unreached(later)}
)`;

/** The number's unanswered rings since anyone last talked to it, for `value` to sum up. */
const missesSinceTalk = (value: SQL) => sql`(
  select ${value} from ${calls} as ${later}
  where ${later.customerPhone} = ${calls.customerPhone} and ${unreached(later)}
    and not exists (
      select 1 from ${calls} as ${answered}
      where ${answered.customerPhone} = ${later.customerPhone}
        and ${answered.startedAt} > ${later.startedAt} and ${answered.status} = 'answered'
    )
)`;

/** How many times the number rang unanswered since anyone last talked to it. */
const missedCount = missesSinceTalk(sql`count(*)`).mapWith(Number);

/** When the number first rang unanswered since anyone last talked to it: how long it has waited. */
const waitingSince = missesSinceTalk(sql`min(${later.startedAt})`).mapWith(calls.startedAt);

/** What a page's cursor holds: the last row's tries, its wait to the microsecond, and its id. */
const Cursor = z.tuple([z.number(), z.string(), z.string()]);

/** The rows after `cursor` in the list's order: most tries first, then the longest wait. */
const after = (cursor: string | undefined) => {
  if (!cursor) return undefined;

  const [tries, at, id] = decodeCursor(Cursor, cursor);

  return sql`(-${missedCount}, ${waitingSince}, ${calls.id}) > (${-tries}, ${at}::timestamptz, ${id})`;
};

/**
 * The numbers to call back: each caller whose latest incoming call nobody answered and who
 * nobody has talked to since, by that call. Repeat callers come first, by how often they rang,
 * then whoever has waited longest. A call in either direction that someone answers takes the
 * number off the list, and so does a callback recorded as reached, booked or a wrong number. The
 * search and filter apply to that latest call, the row shown: a caller whose latest miss was in
 * another queue isn't in this one's.
 */
const list = reads(PERMISSIONS.callView)
  .route({
    summary:
      'List the callers your channels missed and nobody has talked to since, most tries then longest wait first, searched by phone, filtered and paged',
  })
  .input(z.object({ ...FilterInput, ...PageInput }))
  .output(
    z.object({
      calls: z.array(Call.extend({ missedCount: z.number(), waitingSince: z.date() })),
      ...PageOutput,
    }),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    const matches = and(
      conversationSeenBy(member),
      unreached(calls),
      sql`not ${reachedSince}`,
      sql`not ${missedSince}`,
      or(isNull(calls.callbackOutcome), notInArray(calls.callbackOutcome, [...CALLBACK_DONE])),
      input.search ? ilike(calls.customerPhone, likeText(input.search)) : undefined,
      compileFilter(CALL_FILTER, input.filter, { me: member.userId }),
    );

    const rows = await tx
      .select({
        ...callFields,
        missedCount,
        waitingSince,
        // The wait as Postgres prints it, for the cursor: a JS Date keeps only milliseconds.
        waitedAt: sql<string>`${waitingSince}::text`,
      })
      .from(calls)
      .innerJoin(conversations, eq(conversations.id, calls.conversationId))
      .innerJoin(integrationAccounts, eq(integrationAccounts.id, calls.accountId))
      .leftJoin(
        callQueues,
        and(eq(callQueues.accountId, calls.accountId), eq(callQueues.queue, calls.queue)),
      )
      .where(and(matches, after(input.cursor)))
      .orderBy(desc(missedCount), asc(waitingSince), asc(calls.id))
      .limit(input.limit + 1);

    const totalCount = await firstPageCount(input.cursor, () =>
      tx
        .select({ value: count() })
        .from(calls)
        .innerJoin(conversations, eq(conversations.id, calls.conversationId))
        .where(matches),
    );

    const items = rows.slice(0, input.limit);
    const last = items.at(-1);

    const nextCursor =
      rows.length > input.limit && last
        ? encodeCursor([last.missedCount, last.waitedAt, last.id])
        : null;

    return { calls: items, nextCursor, totalCount };
  });

/**
 * Records what came of calling back the caller of an unreached call the member's channels see.
 * Reached, booked and wrong number take the caller off the callbacks list until they ring
 * unreached again; no answer keeps them on it.
 */
const setOutcome = writes(PERMISSIONS.callView)
  .route({
    summary:
      'Record what came of calling back an unreached caller: reached, booked, no answer or wrong number',
  })
  .input(z.object({ id: z.string(), outcome: z.enum(CALLBACK_OUTCOMES) }))
  .output(Call)
  .handler(async ({ input, context: { tx, member } }) => {
    const [saved] = await tx
      .update(calls)
      .set({ callbackOutcome: input.outcome, callbackBy: member.userId, callbackAt: new Date() })
      .where(
        and(
          eq(calls.id, input.id),
          unreached(calls),
          exists(
            tx
              .select({ id: conversations.id })
              .from(conversations)
              .where(and(eq(conversations.id, calls.conversationId), conversationSeenBy(member))),
          ),
        ),
      )
      .returning({ id: calls.id });

    if (!saved) throw new ORPCError('NOT_FOUND', { message: 'No such unreached call' });

    await signalCalls(tx, member.orgId);

    const [row] = await callRows(tx).where(eq(calls.id, saved.id));

    if (!row) throw new ORPCError('NOT_FOUND', { message: 'No such unreached call' });

    return row;
  });

export const callbackProcedures = { list, setOutcome };

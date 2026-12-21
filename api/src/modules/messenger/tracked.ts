import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import type { Tx } from '#/db/client.ts';
import { TRACKED_RECORD_TYPES, trackedValues, visitors } from '#/db/messenger.ts';
import { Visitor, visitorColumns } from '#/modules/inbox/presence.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { reads } from '#/orpc.ts';

type RecordType = (typeof TRACKED_RECORD_TYPES)[number];

/** The most values one write sends, and the longest a value may be as JSON. */
const VALUES_MAX = 100;
const VALUE_LENGTH_MAX = 2000;

/**
 * What a website tells about a visitor or their company, by key: a key of one of core's Data
 * Extensions fields fills that field, any other is tracked here. Null clears the key.
 */
export const TrackedInput = z
  .record(
    z
      .string()
      .min(1)
      .max(100)
      .regex(/^[^\p{Cc}]+$/u, 'no control characters'),
    z.json().nullable(),
  )
  .refine((values) => Object.keys(values).length <= VALUES_MAX, `At most ${VALUES_MAX} values`)
  .refine(
    (values) =>
      Object.values(values).every((value) => JSON.stringify(value).length <= VALUE_LENGTH_MAX),
    `A value is at most ${VALUE_LENGTH_MAX} characters as JSON`,
  );

export type TrackedInput = z.infer<typeof TrackedInput>;

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const DATE = z.union([z.iso.datetime({ offset: true, local: true }), z.iso.date()]);

/**
 * A value read as text, a number and a date, where it reads as one, so filters compare it as
 * each: `"42"` is the number 42 too, and `"2026-12-01"` the date. An empty text is none of them.
 */
export const typedOf = (value: unknown) => {
  const stringValue = typeof value === 'string' ? value : JSON.stringify(value);

  const numberValue =
    typeof value === 'number' ? value : NUMBER.test(stringValue) ? Number(stringValue) : null;

  const dateValue = DATE.safeParse(value).success ? new Date(stringValue) : null;

  return {
    stringValue: stringValue === '' ? null : stringValue,
    numberValue: numberValue !== null && Number.isFinite(numberValue) ? numberValue : null,
    dateValue: dateValue && !Number.isNaN(dateValue.getTime()) ? dateValue : null,
  };
};

/**
 * `values` split into those of core's fields, which core keeps, and the rest, tracked here.
 * `held` is the record's values as core answers them: every field's key, set or not.
 */
export const splitValues = (values: TrackedInput, held: Record<string, unknown>) => {
  const entries = Object.entries(values);

  return {
    fields: Object.fromEntries(entries.filter(([key]) => Object.hasOwn(held, key))),
    tracked: Object.fromEntries(entries.filter(([key]) => !Object.hasOwn(held, key))),
  };
};

type Track = {
  orgId: string;
  recordType: RecordType;
  recordId: string;
  values: TrackedInput;
  /** Only keys the record has no value for take one, and none is cleared. */
  fillOnly: boolean;
};

/**
 * Keeps the tracked values of a record, by key: a sent key takes its new value and null clears
 * it; keys not sent stay as they were.
 */
export const track = async (tx: Tx, { orgId, recordType, recordId, values, fillOnly }: Track) => {
  const entries = Object.entries(values);
  const cleared = entries.flatMap(([key, value]) => (value === null ? [key] : []));

  const rows = entries.flatMap(([key, value]) =>
    value === null ? [] : [{ orgId, recordType, recordId, key, value, ...typedOf(value) }],
  );

  if (cleared.length > 0 && !fillOnly)
    await tx
      .delete(trackedValues)
      .where(
        and(
          eq(trackedValues.recordType, recordType),
          eq(trackedValues.recordId, recordId),
          inArray(trackedValues.key, cleared),
        ),
      );

  if (rows.length === 0) return;

  const insert = tx.insert(trackedValues).values(rows);

  await (fillOnly
    ? insert.onConflictDoNothing()
    : insert.onConflictDoUpdate({
        target: [
          trackedValues.orgId,
          trackedValues.recordType,
          trackedValues.recordId,
          trackedValues.key,
        ],
        set: {
          value: sql`excluded.value`,
          stringValue: sql`excluded.string_value`,
          numberValue: sql`excluded.number_value`,
          dateValue: sql`excluded.date_value`,
          updatedAt: sql`now()`,
        },
      }));
};

export const TrackedValue = createSelectSchema(trackedValues, { value: z.json() }).omit({
  orgId: true,
});

/**
 * The values a website tracked on these customers or companies, by record and key: the panel of
 * a customer, a company and an inbox conversation shows them.
 */
const list = reads(PERMISSIONS.inboxView)
  .route({ summary: 'List the values websites tracked on customers or companies' })
  .input(
    z.object({
      recordType: z.enum(TRACKED_RECORD_TYPES),
      recordIds: z.array(z.string()).min(1).max(50),
    }),
  )
  .output(z.array(TrackedValue))
  .handler(({ input, context: { tx } }) =>
    tx
      .select()
      .from(trackedValues)
      .where(
        and(
          eq(trackedValues.recordType, input.recordType),
          inArray(trackedValues.recordId, input.recordIds),
        ),
      )
      .orderBy(asc(trackedValues.recordId), asc(trackedValues.key))
      .limit(1000),
  );

/**
 * What the messenger knows of a customer, which the customer's Tracked data tab shows above the
 * values: online now, last seen and visits. Null for a customer who never opened a messenger.
 */
const visitor = reads(PERMISSIONS.inboxView)
  .route({ summary: "Get a customer's messenger visitor: online status, last seen and visits" })
  .input(z.object({ customerId: z.string() }))
  .output(Visitor.nullable())
  .handler(async ({ input, context: { tx } }) => {
    const [row] = await tx
      .select(visitorColumns)
      .from(visitors)
      .where(eq(visitors.customerId, input.customerId));

    return row ?? null;
  });

export const trackedValueProcedures = { list, visitor };

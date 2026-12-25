import { DrizzleQueryError, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { DatabaseError, Pool } from 'pg';
import { config, PLUGIN } from '#/config.ts';
import { logger } from '#/logger.ts';
import * as agentSchema from './agents.ts';
import * as availabilitySchema from './availability.ts';
import * as whatsappSchema from './whatsapp.ts';
import * as formSchema from './forms.ts';
import * as helpCenterSchema from './helpcenter.ts';
import * as inboxSchema from './inbox.ts';
import * as integrationSchema from './integrations.ts';
import * as mailSchema from './mail.ts';
import * as messengerSchema from './messenger.ts';
import * as publicSchema from './public.ts';
import * as schema from './schema.ts';
import * as surveySchema from './surveys.ts';
import * as tagSchema from './tags.ts';
import * as teamSchema from './teams.ts';
import * as ticketSchema from './tickets.ts';

export const pool = new Pool({
  connectionString: config.dataUrl,
  application_name: PLUGIN,
  max: config.pool.max,
  connectionTimeoutMillis: config.pool.connectMs,
  idle_in_transaction_session_timeout: config.pool.idleInTransactionMs,
});

pool.on('connect', (client) => {
  client.on('error', (error) => {
    logger.error({ err: error }, 'database connection failed');
  });
});

pool.on('error', () => undefined);

export const db = drizzle({
  client: pool,
  schema: {
    ...schema,
    ...ticketSchema,
    ...teamSchema,
    ...tagSchema,
    ...helpCenterSchema,
    ...formSchema,
    ...surveySchema,
    ...publicSchema,
    ...agentSchema,
    ...inboxSchema,
    ...availabilitySchema,
    ...whatsappSchema,
    ...messengerSchema,
    ...integrationSchema,
    ...mailSchema,
  },
  casing: 'snake_case',
});

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The unique index a failed write hit (Postgres 23505), or undefined for any other error. */
export const uniqueViolation = (error: unknown) => {
  const cause = error instanceof DrizzleQueryError ? error.cause : error;

  return cause instanceof DatabaseError && cause.code === '23505' ? cause.constraint : undefined;
};

/**
 * Whether a failed write is Postgres refusing the data itself (class 22), such as text with a NUL
 * byte: the same write fails every time.
 */
export const refusedData = (error: unknown) => {
  const cause = error instanceof DrizzleQueryError ? error.cause : error;

  return cause instanceof DatabaseError && cause.code?.startsWith('22') === true;
};

/**
 * Runs `fn` in a transaction scoped to one organisation. Row-level security
 * shows and accepts only that organisation's rows, so queries carry no org
 * filter, and every query that touches a table goes through here. Its statements get the pool's
 * time limit; migrations run outside it, so a long index build isn't cut short.
 */
export const withOrg = <T>(orgId: string, fn: (tx: Tx) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.org_id', ${orgId}, true), set_config('statement_timeout', ${String(config.pool.statementMs)}, true)`,
    );

    return fn(tx);
  });

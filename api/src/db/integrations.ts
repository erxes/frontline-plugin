import { and, eq, sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  jsonb,
  primaryKey,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { integrations } from './inbox.ts';
import { id, stamps, table } from './table.ts';

/**
 * Where conversations come from besides the messenger. Each provider's code lives in
 * `api/src/modules/integrations/providers`, and shared code never names one.
 */
export const PROVIDERS = [
  'facebook',
  'instagram',
  'whatsapp',
  'telegram',
  'discord',
  'mail',
  'call',
  'callpro',
] as const;

export const ACCOUNT_STATUSES = ['healthy', 'broken', 'disconnected'] as const;

/** One account is connected once per organisation. A second connect fails with 23505. */
export const ACCOUNT_EXTERNAL_INDEX = 'frontline_integration_accounts_org_provider_external_key';

/**
 * Something an organisation connected at a provider: a Facebook page, an Instagram account, a
 * Telegram or Discord bot, a mailbox. It keeps only the provider's id for it, its settings and
 * its secrets; conversations, messages and customers are the inbox's.
 */
export const integrationAccounts = table(
  'integration_accounts',
  {
    id: id(),
    orgId: text().notNull(),
    provider: text({ enum: PROVIDERS }).notNull(),
    /** The provider's id: a page or Instagram account id, a bot's user id, the mail address. */
    externalId: text().notNull(),
    name: text().notNull(),
    /** Settings without secrets, as the provider's `Config` schema reads them. */
    config: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** Tokens and passwords, sealed by `sealSecret` (`modules/integrations/secrets.ts`). */
    secret: text().notNull(),
    /**
     * The core connection the account came through (`integrations.usable`): a Facebook page or
     * Instagram account connected with the organisation's Facebook connection. Its app's secret
     * checks the account's webhook signatures. Null for other providers, and for pages connected
     * before frontline used core's connection.
     */
    connectionId: text(),
    /** Where a pull left off, such as the last mail uid seen. */
    syncState: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    status: text({ enum: ACCOUNT_STATUSES }).notNull().default('healthy'),
    /** Why the provider last refused the account. */
    error: text(),
    checkedAt: timestamp({ withTimezone: true }),
    ...stamps(),
  },
  (t) => [
    unique(ACCOUNT_EXTERNAL_INDEX).on(t.orgId, t.provider, t.externalId),
    unique('frontline_integration_accounts_org_id_key').on(t.orgId, t.id),
    check(
      'frontline_integration_accounts_provider_check',
      sql`${t.provider} in ('facebook', 'instagram', 'whatsapp', 'telegram', 'discord', 'mail', 'call', 'callpro')`,
    ),
    check(
      'frontline_integration_accounts_status_check',
      sql`${t.status} in ('healthy', 'broken', 'disconnected')`,
    ),
  ],
);

/**
 * A shared place at the provider where people write to a connected account: a Discord server's
 * channel, or a thread under one (`parentId`). A conversation's `externalId` names its room.
 * `integrationId` is the integration a member picked to take every message in the room and its
 * threads; null takes only what is meant for the account. An account with a room picked shows each
 * conversation only in its own integration's channel (`modules/integrations/routing.ts`).
 */
export const accountRooms = table(
  'account_rooms',
  {
    orgId: text().notNull(),
    accountId: text().notNull(),
    /** The provider's id for the room. */
    externalId: text().notNull(),
    name: text().notNull(),
    /** The provider's id of the room a thread hangs under. */
    parentId: text(),
    serverId: text().notNull(),
    serverName: text().notNull(),
    integrationId: text(),
    /** When the messages from before the pick were loaded; null until they are. */
    loadedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    primaryKey({
      name: 'frontline_account_rooms_pkey',
      columns: [t.orgId, t.accountId, t.externalId],
    }),
    foreignKey({
      name: 'frontline_account_rooms_account_fkey',
      columns: [t.orgId, t.accountId],
      foreignColumns: [integrationAccounts.orgId, integrationAccounts.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'frontline_account_rooms_integration_fkey',
      columns: [t.integrationId],
      foreignColumns: [integrations.id],
    }).onDelete('set null'),
    index('frontline_account_rooms_org_integration_idx').on(t.orgId, t.integrationId),
  ],
);

export const connectedAccount = sql`${integrationAccounts.status} <> 'disconnected'`;

/** Each connect seals with a fresh nonce, so a late job cannot write through a reconnect. */
export const currentConnection = (
  row: Pick<typeof integrationAccounts.$inferSelect, 'id' | 'secret'>,
) =>
  and(
    connectedAccount,
    eq(integrationAccounts.id, row.id),
    eq(integrationAccounts.secret, row.secret),
  );

import { boolean, foreignKey, index, integer, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { messages } from './inbox.ts';
import { integrationAccounts } from './integrations.ts';
import { id, table } from './table.ts';

/** Short-lived, member-bound business token between code exchange and number selection. */
export const whatsappSignups = table(
  'whatsapp_signups',
  {
    id: id(),
    orgId: text().notNull(),
    userId: text().notNull(),
    wabaId: text().notNull(),
    businessName: text().notNull(),
    businessId: text(),
    secret: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [index('frontline_whatsapp_signups_expiry_idx').on(t.orgId, t.expiresAt)],
);

export const RECEIPTS = ['sent', 'delivered', 'read', 'failed'] as const;

/** A receipt can beat the Graph response. The send then links it to the canonical reply. */
export const whatsappParts = table(
  'whatsapp_parts',
  {
    id: id(),
    orgId: text().notNull(),
    accountId: text().notNull(),
    wamid: text().notNull(),
    messageId: text(),
    position: integer(),
    status: text({ enum: RECEIPTS }).notNull().default('sent'),
    reason: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'frontline_whatsapp_parts_account_fkey',
      columns: [t.orgId, t.accountId],
      foreignColumns: [integrationAccounts.orgId, integrationAccounts.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'frontline_whatsapp_parts_message_fkey',
      columns: [t.orgId, t.messageId],
      foreignColumns: [messages.orgId, messages.id],
    }).onDelete('cascade'),
    unique('frontline_whatsapp_parts_wamid_key').on(t.orgId, t.accountId, t.wamid),
    unique('frontline_whatsapp_parts_position_key').on(t.orgId, t.messageId, t.position),
    index('frontline_whatsapp_parts_created_idx').on(t.orgId, t.createdAt),
  ],
);

/** Only senders with a business-scoped user ID need a bridge when Meta hides or reveals a phone. */
export const whatsappIdentities = table(
  'whatsapp_identities',
  {
    id: id(),
    orgId: text().notNull(),
    accountId: text().notNull(),
    businessUserId: text().notNull(),
    phone: text(),
    userFirst: boolean().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'frontline_whatsapp_identities_account_fkey',
      columns: [t.orgId, t.accountId],
      foreignColumns: [integrationAccounts.orgId, integrationAccounts.id],
    }).onDelete('cascade'),
    unique('frontline_whatsapp_identities_user_key').on(t.orgId, t.accountId, t.businessUserId),
    unique('frontline_whatsapp_identities_phone_key').on(t.orgId, t.accountId, t.phone),
  ],
);

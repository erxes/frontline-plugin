import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  primaryKey,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { conversations, integrations, messages } from './inbox.ts';
import { integrationAccounts } from './integrations.ts';
import { id, stamps, table } from './table.ts';

/** The providers whose accounts are Meta pages and Instagram accounts, run on a Meta app. */
export const META_PROVIDERS = ['facebook', 'instagram'] as const;

export type MetaProvider = (typeof META_PROVIDERS)[number];

/** What Meta says about an ad a customer opened; each field is null when it didn't. */
const adColumns = () => ({
  adId: text(),
  title: text(),
  body: text(),
  /** The ad or its post on Facebook or Instagram. */
  url: text(),
  /** WhatsApp's id for the click (`ctwa_clid`), which a sale reported back to Meta names. */
  clickId: text(),
});

/** A sender's last ad click, including its timestamp after use to ignore retries. */
export const metaReferrals = table(
  'meta_referrals',
  {
    id: id(),
    orgId: text().notNull(),
    integrationId: text().notNull(),
    senderId: text().notNull(),
    openedAt: timestamp({ withTimezone: true }).notNull(),
    ...adColumns(),
    postId: text(),
    /** The ad's picture on Meta's CDN, whose link expires. */
    sourcePictureUrl: text(),
    consumedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'frontline_meta_referrals_integration_fkey',
      columns: [t.orgId, t.integrationId],
      foreignColumns: [integrations.orgId, integrations.id],
    }).onDelete('cascade'),
    unique('frontline_meta_referrals_org_integration_sender_key').on(
      t.orgId,
      t.integrationId,
      t.senderId,
    ),
    index('frontline_meta_referrals_org_opened_idx').on(t.orgId, t.openedAt),
  ],
);

/**
 * An ad that brought the customer to a conversation, kept with it: the click the message
 * `messageId` followed. A later click adds a row, so the first one stays.
 */
export const conversationAds = table(
  'conversation_ads',
  {
    id: id(),
    orgId: text().notNull(),
    conversationId: text().notNull(),
    messageId: text().notNull(),
    openedAt: timestamp({ withTimezone: true }).notNull(),
    ...adColumns(),
    /** The ad's picture in core's storage, once it is copied there. */
    pictureUrl: text(),
  },
  (t) => [
    foreignKey({
      name: 'frontline_conversation_ads_conversation_fkey',
      columns: [t.orgId, t.conversationId],
      foreignColumns: [conversations.orgId, conversations.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'frontline_conversation_ads_message_fkey',
      columns: [t.orgId, t.messageId],
      foreignColumns: [messages.orgId, messages.id],
    }).onDelete('cascade'),
    unique('frontline_conversation_ads_org_message_key').on(t.orgId, t.messageId),
    unique('frontline_conversation_ads_org_conversation_opened_key').on(
      t.orgId,
      t.conversationId,
      t.openedAt,
    ),
  ],
);

/** A persistent menu item: a button that comes back as the customer's message, or a link. */
export const BotMenuItem = z.discriminatedUnion('type', [
  z.object({
    id: z.string().min(1).max(64),
    type: z.literal('postback'),
    title: z.string().trim().min(1).max(30),
  }),
  z.object({
    id: z.string().min(1).max(64),
    type: z.literal('link'),
    title: z.string().trim().min(1).max(30),
    url: z.url(),
  }),
]);

/** A question Messenger and Instagram offer a customer before their first message. */
export const IceBreaker = z.object({
  id: z.string().min(1).max(64),
  question: z.string().trim().min(1).max(80),
});

export const BOT_STATUSES = ['healthy', 'broken'] as const;

/** A page or Instagram account has one bot. A second fails with 23505. */
export const BOT_ACCOUNT_INDEX = 'frontline_meta_bots_org_account_key';

/**
 * The Messenger or Instagram profile frontline sets on a connected page or account: its persistent
 * menu, ice breakers and Get Started button. A tap comes back as a postback message
 * whose payload names the bot and the item. Removing the account removes its bot.
 */
export const metaBots = table(
  'meta_bots',
  {
    id: id(),
    orgId: text().notNull(),
    accountId: text().notNull(),
    name: text().notNull(),
    persistentMenu: jsonb().$type<z.infer<typeof BotMenuItem>[]>().notNull().default([]),
    iceBreakers: jsonb().$type<z.infer<typeof IceBreaker>[]>().notNull().default([]),
    /** The Get Started button's label; Messenger only. */
    getStartedText: text(),
    status: text({ enum: BOT_STATUSES }).notNull().default('healthy'),
    /** Why Meta last refused the profile. */
    error: text(),
    syncedAt: timestamp({ withTimezone: true }),
    ...stamps(),
  },
  (t) => [
    foreignKey({
      name: 'frontline_meta_bots_account_fkey',
      columns: [t.orgId, t.accountId],
      foreignColumns: [integrationAccounts.orgId, integrationAccounts.id],
    }).onDelete('cascade'),
    unique(BOT_ACCOUNT_INDEX).on(t.orgId, t.accountId),
    check('frontline_meta_bots_status_check', sql`${t.status} in ('healthy', 'broken')`),
  ],
);

export const PRIVATE_REPLY_STATUSES = ['sending', 'sent', 'refused', 'unknown'] as const;

export const metaPrivateReplies = table(
  'meta_private_replies',
  {
    orgId: text().notNull(),
    provider: text({ enum: META_PROVIDERS }).notNull(),
    commentId: text().notNull(),
    accountId: text().notNull(),
    idempotencyKey: text().notNull(),
    status: text({ enum: PRIVATE_REPLY_STATUSES }).notNull(),
    metaMessageId: text(),
    recipientId: text(),
    metaCode: integer(),
    metaSubcode: integer(),
    error: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    primaryKey({
      name: 'frontline_meta_private_replies_pkey',
      columns: [t.orgId, t.provider, t.commentId],
    }),
    foreignKey({
      name: 'frontline_meta_private_replies_account_fkey',
      columns: [t.orgId, t.accountId],
      foreignColumns: [integrationAccounts.orgId, integrationAccounts.id],
    }).onDelete('cascade'),
    index('frontline_meta_private_replies_org_account_created_idx').on(
      t.orgId,
      t.accountId,
      t.createdAt,
    ),
    check(
      'frontline_meta_private_replies_provider_check',
      sql`${t.provider} in ('facebook', 'instagram')`,
    ),
    check(
      'frontline_meta_private_replies_status_check',
      sql`${t.status} in ('sending', 'sent', 'refused', 'unknown')`,
    ),
  ],
);

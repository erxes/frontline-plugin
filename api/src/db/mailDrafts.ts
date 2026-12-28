import { boolean, foreignKey, index, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { conversations, messages } from './inbox.ts';
import { id, table } from './table.ts';

/**
 * A reply an automation wrote to a mail (`draftMail`), for a member to edit, send or delete. It
 * never reaches the customer by itself. A mail gets one, and it goes with the mail it answers.
 */
export const mailDrafts = table(
  'mail_drafts',
  {
    id: id(),
    orgId: text().notNull(),
    conversationId: text().notNull(),
    /** The mail it answers. */
    messageId: text().notNull(),
    subject: text().notNull(),
    content: text().notNull(),
    /** Whether sending it resolves the conversation. */
    resolves: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'frontline_mail_drafts_conversation_fkey',
      columns: [t.orgId, t.conversationId],
      foreignColumns: [conversations.orgId, conversations.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'frontline_mail_drafts_message_fkey',
      columns: [t.orgId, t.messageId],
      foreignColumns: [messages.orgId, messages.id],
    }).onDelete('cascade'),
    uniqueIndex('frontline_mail_drafts_org_message_key').on(t.orgId, t.messageId),
    index('frontline_mail_drafts_org_conversation_idx').on(t.orgId, t.conversationId, t.createdAt),
  ],
);

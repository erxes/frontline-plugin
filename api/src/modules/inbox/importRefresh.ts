import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '#/db/client.ts';
import { conversations, messages } from '#/db/inbox.ts';
import type { StoredFile } from '#/db/table.ts';
import { signalMembers } from './shared.ts';

/** An imported message as it is written: its text already made from its markup. */
type Written = {
  id: string;
  createdAt: Date;
  content: string;
  html: string | null;
  mentionedUserIds: string[];
  attachments: StoredFile[];
};

/**
 * Writes again the text and files of the messages an earlier import of conversation `id` wrote,
 * matched by their old ids and dates, for an export fixed since. Nothing else changes: messages
 * written here since, a message a member edited, the conversation's tags, assignee and status all
 * stay. Members a refreshed message names join the conversation's mentions. When the newest message
 * the customer sees is one of them, the conversation's preview follows it, and open inbox screens
 * refresh.
 * Returns how many messages it wrote.
 */
export const refreshImported = async (tx: Tx, orgId: string, id: string, list: Written[]) => {
  // One transaction's queries run in turn on its connection, whichever order they are sent. Each
  // update checks the message again, so one a member edits meanwhile stays, and a message written
  // here since the import keeps its own text: its date is not the imported one.
  const rows = await Promise.all(
    list.map(({ id: messageId, createdAt, content, html, mentionedUserIds, attachments }) =>
      tx
        .update(messages)
        .set({ content, html, mentionedUserIds, attachments })
        .where(
          and(
            eq(messages.id, messageId),
            eq(messages.conversationId, id),
            eq(messages.createdAt, createdAt),
            isNull(messages.editedAt),
          ),
        )
        .returning({ id: messages.id }),
    ),
  );

  const ids = rows.flat().map((row) => row.id);

  if (ids.length === 0) return 0;

  const mentioned = list
    .filter((message) => ids.includes(message.id))
    .flatMap((message) => message.mentionedUserIds);

  // The newest shown message is read in the same statement that writes the preview, so a message
  // written meanwhile is never replaced by an older one.
  const newest = sql`(select ${messages.id} as id, ${messages.content} as content from ${messages}
    where ${messages.conversationId} = ${id} and ${messages.internal} = false
    order by ${messages.createdAt} desc, ${messages.id} desc limit 1)`;

  await tx
    .update(conversations)
    .set({
      mentionedUserIds: sql`array(select distinct unnest(${conversations.mentionedUserIds} || ${sql.param(mentioned)}::text[]))`,
      content: sql`coalesce((select newest.content from ${newest} newest
        where newest.id = any(${sql.param(ids)}::text[])), ${conversations.content})`,
    })
    .where(eq(conversations.id, id));

  await signalMembers(tx, orgId, [id]);

  return ids.length;
};

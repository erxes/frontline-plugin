import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Tx } from '#/db/client.ts';
import { conversations, messages } from '#/db/inbox.ts';
import type { StoredFile } from '#/db/table.ts';
import { signalMembers } from './shared.ts';

/** An imported message as it is written: its text already made from its markup. */
type Written = {
  id: string;
  content: string;
  html: string | null;
  mentionedUserIds: string[];
  attachments: StoredFile[];
};

/**
 * Writes again the text and files of the messages an earlier import of conversation `id` wrote,
 * matched by their old ids, for an export fixed since. Nothing else changes: messages written here
 * since, a message a member edited, the conversation's tags, assignee and status all stay. When
 * the newest message the customer sees is one of them, the conversation's preview follows it, and
 * open inbox screens refresh.
 * Returns how many messages it wrote.
 */
export const refreshImported = async (tx: Tx, orgId: string, id: string, list: Written[]) => {
  if (list.length === 0) return 0;

  const kept = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, id),
        inArray(
          messages.id,
          list.map((message) => message.id),
        ),
        isNull(messages.editedAt),
      ),
    );

  const ids = new Set(kept.map((row) => row.id));
  const changed = list.filter((message) => ids.has(message.id));

  // One transaction's queries run in turn on its connection, whichever order they are sent.
  await Promise.all(
    changed.map(({ id: messageId, content, html, mentionedUserIds, attachments }) =>
      tx
        .update(messages)
        .set({ content, html, mentionedUserIds, attachments })
        .where(eq(messages.id, messageId)),
    ),
  );

  const [newest] = await tx
    .select({ id: messages.id, content: messages.content })
    .from(messages)
    .where(and(eq(messages.conversationId, id), eq(messages.internal, false)))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);

  if (newest && ids.has(newest.id))
    await tx.update(conversations).set({ content: newest.content }).where(eq(conversations.id, id));

  if (changed.length > 0) await signalMembers(tx, orgId, [id]);

  return changed.length;
};

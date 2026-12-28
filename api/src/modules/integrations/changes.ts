import { eq } from 'drizzle-orm';
import { withOrg } from '#/db/client.ts';
import { conversations, messages } from '#/db/inbox.ts';
import type { StoredFile } from '#/db/table.ts';
import { signalConversations } from '../inbox/shared.ts';
import { previewAfter } from '../inbox/written.ts';
import { integrationOf, keptMessage } from './inbound.ts';
import { keepFiles, textWith } from './inboundFiles.ts';
import type { AccountRow, InboundChange, InboundFile, InboundMessage } from './provider.ts';
import { stillConnected } from './store.ts';

/**
 * The files an edited message has now: the ones it `had`, found by name and size, stay as they are
 * in core's storage, and only new ones are fetched.
 */
const filesNow = (had: StoredFile[], files: InboundFile[]) => {
  const left = [...had];

  return files.map((file) => {
    const index = left.findIndex((kept) => kept.name === file.name && kept.size === file.size);

    return (index === -1 ? undefined : left.splice(index, 1)[0]) ?? file;
  });
};

/**
 * Changes a message in the inbox as it changed at the provider: a customer's, or the votes on a
 * poll the team sent. The conversation neither reopens nor turns unread, and no agent or
 * automation hears of it. A message the inbox doesn't have stays as it is. `changeOf` runs only for a message that
 * can change, so it may ask the provider what the message is now; null changes nothing.
 */
export const deliverChange = async (
  row: AccountRow,
  about: Pick<InboundMessage, 'threadId' | 'messageId'>,
  changeOf: () => Promise<InboundChange | null>,
) => {
  const integrationId = await integrationOf(row);
  const kept = integrationId ? await keptMessage(row.orgId, integrationId, about) : undefined;

  if (!kept) return;

  const change = await changeOf();

  if (!change || (change.edited && !kept.customerId)) return;

  const { edited, blocks } = change;

  // Core's storage is asked before the transaction opens.
  const written =
    edited &&
    textWith(
      edited.text,
      await keepFiles(row, about.messageId, filesNow(kept.attachments, edited.files)),
    );

  await withOrg(row.orgId, async (tx) => {
    if (!(await stillConnected(tx, row))) return;

    // Locked before its message, in the order a new message takes them.
    const [conversation] = await tx
      .select({ id: conversations.id, customerId: conversations.customerId })
      .from(conversations)
      .where(eq(conversations.id, kept.conversationId))
      .for('update');

    if (!conversation) return;

    await tx
      .update(messages)
      .set({ ...written, blocks, editedAt: edited?.at })
      .where(eq(messages.id, kept.id));

    if (written)
      await tx
        .update(conversations)
        .set({ content: previewAfter(conversation.id, [kept.id]) })
        .where(eq(conversations.id, conversation.id));

    await signalConversations(tx, row.orgId, [conversation]);
  });
};

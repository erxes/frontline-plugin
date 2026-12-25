import { and, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, messages } from '#/db/inbox.ts';
import { RECEIPTS, whatsappParts as parts } from '#/db/whatsapp.ts';
import { signalConversations } from '#/modules/inbox/shared.ts';
import { AccountRefused, SendRejected, type AccountRow } from '../../provider.ts';
import { ProviderRefused } from '../../providerApi.ts';
import { stillConnected } from '../../store.ts';
import { explanation } from './graph.ts';

const Receipt = z.object({
  id: z.string().min(1),
  status: z.enum(RECEIPTS),
  errors: z.array(z.object({ code: z.number().optional() })).optional(),
});

const activeParts = (id: string) => and(eq(parts.messageId, id), isNotNull(parts.position));

/** Keep delivered positions across retries. A deliberate edit starts a new set of parts. */
export const previousParts = (row: AccountRow, messageId: string) =>
  withOrg(row.orgId, async (tx) => {
    const [message] = await tx
      .select({ editedAt: messages.editedAt })
      .from(messages)
      .where(eq(messages.id, messageId));

    await tx
      .update(parts)
      .set({ position: null })
      .where(
        and(
          activeParts(messageId),
          or(
            eq(parts.status, 'failed'),
            message?.editedAt ? lt(parts.createdAt, message.editedAt) : undefined,
          ),
        ),
      );
    const kept = await tx.select().from(parts).where(activeParts(messageId));

    return new Map(kept.map((part) => [part.position, part.wamid]));
  });

/** A quote or reaction can refer to any part. The inbox knows the first wamid. */
export const originalId = async (row: AccountRow, wamid: string) =>
  withOrg(row.orgId, async (tx) => {
    const [reply] = await tx
      .select({ externalId: messages.externalId })
      .from(parts)
      .innerJoin(messages, eq(messages.id, parts.messageId))
      .where(and(eq(parts.accountId, row.id), eq(parts.wamid, wamid)));

    return reply?.externalId ?? wamid;
  });

const target = [parts.orgId, parts.accountId, parts.wamid];

/** The upsert preserves a status received even before the POST returned its wamid. */
export const linkPart = (row: AccountRow, messageId: string, position: number, wamid: string) =>
  withOrg(row.orgId, async (tx) => {
    const [linked] = await tx
      .insert(parts)
      .values({ orgId: row.orgId, accountId: row.id, messageId, position, wamid })
      .onConflictDoUpdate({
        target,
        set: { messageId, position },
        setWhere: isNull(parts.messageId),
      })
      .returning({ id: parts.id });

    if (!linked) throw new Error('WhatsApp returned a previously used message ID');
  });

const failureNote = async (tx: Tx, orgId: string, conversationId: string, reason: string) => {
  await tx
    .insert(messages)
    .values({ orgId, conversationId, content: `WhatsApp: ${reason}`, internal: true });
};

/** Serialize callbacks on the canonical reply. A multi-part reply is only as far as its slowest part. */
const reconcile = async (tx: Tx, orgId: string, messageId: string, signal: boolean) => {
  const [message] = await tx
    .select({ status: messages.deliveryStatus, conversationId: messages.conversationId })
    .from(messages)
    .where(eq(messages.id, messageId))
    .for('update');

  if (!message || (message.status !== 'sent' && message.status !== 'delivered')) return;
  const rows = await tx.select().from(parts).where(activeParts(messageId));

  if (!rows.length) return;
  const failure = rows.find((p) => p.status === 'failed');

  const status = failure
    ? 'failed'
    : rows.every((p) => p.status === 'read')
      ? 'read'
      : rows.every((p) => p.status === 'read' || p.status === 'delivered')
        ? 'delivered'
        : 'sent';

  if (status === message.status || (message.status === 'delivered' && status !== 'read')) return;
  await tx
    .update(messages)
    .set({ deliveryStatus: status, customerReadAt: status === 'read' ? new Date() : undefined })
    .where(eq(messages.id, messageId));

  if (failure)
    await failureNote(tx, orgId, message.conversationId, failure.reason ?? explanation());

  if (!signal) return;

  const changed = await tx
    .select({ id: conversations.id, customerId: conversations.customerId })
    .from(conversations)
    .where(eq(conversations.id, message.conversationId));

  await signalConversations(tx, orgId, changed);
};

export const afterSend = async (tx: Tx, orgId: string, messageId: string, error?: unknown) => {
  if (!error) return reconcile(tx, orgId, messageId, false);

  const [message] = await tx
    .select({ conversationId: messages.conversationId })
    .from(messages)
    .where(eq(messages.id, messageId));

  if (!message) return;

  const reason =
    error instanceof SendRejected ||
    error instanceof ProviderRefused ||
    error instanceof AccountRefused
      ? error.message
      : 'The send could not be confirmed. Check the conversation before retrying.';

  await failureNote(tx, orgId, message.conversationId, reason);
};

export const receiveStatus = async (row: AccountRow, raw: unknown) => {
  const receipt = Receipt.safeParse(raw).data;

  if (!receipt) return;
  const { status, id: wamid } = receipt;
  const reason = status === 'failed' ? explanation(receipt.errors?.[0]?.code) : null;
  await withOrg(row.orgId, async (tx) => {
    if (!(await stillConnected(tx, row))) return;

    const [updated] = await tx
      .insert(parts)
      .values({ orgId: row.orgId, accountId: row.id, wamid, status, reason })
      .onConflictDoUpdate({
        target,
        set: { status, reason },
        setWhere: sql`(${parts.status} = 'sent' and excluded.status <> 'sent')
          or (${parts.status} = 'delivered' and excluded.status = 'read')`,
      })
      .returning({ messageId: parts.messageId, position: parts.position });

    if (updated?.messageId && updated.position !== null)
      await reconcile(tx, row.orgId, updated.messageId, true);
  });
};

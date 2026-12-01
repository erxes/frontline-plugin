import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { core, refusedByCore } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { type Tx, uniqueViolation } from '#/db/client.ts';
import { CONVERSATION_STATUSES, conversations, integrations, messages } from '#/db/inbox.ts';
import { Attachment, StoredFile } from '#/db/table.ts';
import { writesWithCore } from '#/orpc.ts';
import { channelFor } from '../channels/access.ts';
import { imported } from './adapters.ts';
import { Content, Html, writtenText } from './html.ts';
import { refreshImported } from './importRefresh.ts';
import { insertIntegration } from './insertIntegration.ts';
import { signalMembers } from './shared.ts';

const At = z.coerce.date();

/**
 * An id from the old inbox, which the row keeps: importing it again finds the first copy. Its
 * characters and length fit a live signal's topic, `conversation.<id>` (`core_live_signal()`).
 */
const OldId = z.string().regex(/^[\w.:-]{1,80}$/, 'An id is 1 to 80 letters, digits or ._:-');

const ImportedMessage = z.object({
  id: OldId,
  /** Who wrote it: the customer, or the team's side (a member, or a bot when `userId` is null). */
  from: z.enum(['customer', 'team']),
  /** The member who wrote it, as a core user id; null for a bot or a member no longer here. */
  userId: z.string().nullable().default(null),
  content: Content.default(''),
  /** Rich text, sanitized as a member's (`html.ts`); `content` then becomes its text. */
  html: Html.optional(),
  /**
   * Files at the web address the old inbox kept them, which the row keeps as it is, or copied to
   * core's storage first (`/core/v1/files/<id>/download`).
   */
  attachments: z
    .array(
      z.union([Attachment, StoredFile.extend({ url: z.url({ protocol: /^https?$/ }).max(2000) })]),
    )
    .max(50)
    .default([]),
  internal: z.boolean().default(false),
  createdAt: At,
});

const ImportedConversation = z.object({
  id: OldId,
  channelId: z.string(),
  /**
   * The channel's integration the conversation came through, when its account is connected here;
   * null puts it in the channel's Imported history integration, made the first time.
   */
  integrationId: z.string().nullable().default(null),
  /** A core customer id. */
  customerId: z.string().min(1),
  /** A core user id. */
  assigneeId: z.string().nullable().default(null),
  status: z.enum(CONVERSATION_STATUSES).default('resolved'),
  createdAt: At,
  /** When it was resolved; left out, a resolved one counts its last message. Null keeps none. */
  resolvedAt: At.nullable().optional(),
  /**
   * Imported before, its messages' text and files are written again from these, matched by id:
   * for an export fixed since. Nothing else about the conversation changes.
   */
  refresh: z.boolean().default(false),
  messages: z
    .array(ImportedMessage)
    .max(5000)
    .refine((list) => new Set(list.map((one) => one.id)).size === list.length, {
      message: 'Each message needs its own id',
    }),
});

type ImportedConversation = z.output<typeof ImportedConversation>;

const Imported = z.object({
  id: z.string(),
  channelId: z.string(),
  integrationId: z.string(),
  messageCount: z.number().int(),
  /** False when the conversation was imported before: it is returned as it stood. */
  created: z.boolean(),
  /** How many messages `refresh` wrote again; 0 otherwise. */
  refreshed: z.number().int(),
});

/** Whether core knows the customer, asked before the transaction opens. */
const customerKnown = async (member: PluginMember, input: ImportedConversation) => {
  try {
    await core.forOrg(member.orgId).customers.get({ id: input.customerId });
  } catch (error) {
    if (refusedByCore(error))
      throw new ORPCError('BAD_REQUEST', { message: 'Core has no such customer' });

    throw error;
  }
};

const lock = (tx: Tx, key: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);

/**
 * The integration the conversation goes in: the one named, which must be the channel's, or the
 * channel's oldest Imported history integration, made the first time under the channel's lock.
 */
const integrationOf = async (tx: Tx, member: PluginMember, input: ImportedConversation) => {
  if (input.integrationId) {
    const [row] = await tx
      .select({ channelId: integrations.channelId })
      .from(integrations)
      .where(eq(integrations.id, input.integrationId));

    if (!row) throw new ORPCError('NOT_FOUND', { message: 'No such integration' });

    if (row.channelId !== input.channelId)
      throw new ORPCError('BAD_REQUEST', { message: 'That integration is in another channel' });

    return input.integrationId;
  }

  const [existing] = await tx
    .select({ id: integrations.id })
    .from(integrations)
    .where(and(eq(integrations.channelId, input.channelId), eq(integrations.kind, imported.kind)))
    .orderBy(asc(integrations.createdAt), asc(integrations.id))
    .limit(1);

  if (existing) return existing.id;

  const created = await insertIntegration(tx, member, {
    channelId: input.channelId,
    kind: imported.kind,
    name: imported.label,
    config: {},
  });

  return created.id;
};

/** Each id's place among `ids` as the database orders text, which the inbox lists messages by. */
const idOrder = async (tx: Tx, ids: string[]) => {
  const { rows } = await tx.execute<{ id: string }>(
    sql`select id from unnest(${sql.param(ids)}::text[]) as id order by id`,
  );

  return new Map(rows.map((row, place) => [row.id, place]));
};

/** The messages with their text and mentions, oldest first, in the order the inbox lists them. */
const inOrder = async (tx: Tx, list: ImportedConversation['messages']) => {
  const rank = await idOrder(
    tx,
    list.map((message) => message.id),
  );

  // Oldest first; a tie goes by id, as the inbox lists them newest first by date then id.
  return list
    .map(({ content, html, ...message }) => {
      const text = writtenText({ content, html });

      // Only the team mentions members: a customer's markup names no one.
      return message.from === 'team'
        ? { ...message, ...text }
        : { ...message, ...text, mentionedUserIds: [] };
    })
    .toSorted(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0),
    );
};

const summaryOf = (tx: Tx, id: string) =>
  tx
    .select({
      id: conversations.id,
      channelId: conversations.channelId,
      integrationId: conversations.integrationId,
      messageCount: conversations.messageCount,
    })
    .from(conversations)
    .where(eq(conversations.id, id));

/** With `refresh`, writes again the messages an earlier import of this conversation wrote. */
const refreshOf = async (
  tx: Tx,
  member: PluginMember,
  input: ImportedConversation,
  same: { channelId: string },
) => {
  if (!input.refresh) return 0;

  // Only the channel the caller may change is written again.
  if (same.channelId !== input.channelId)
    throw new ORPCError('CONFLICT', { message: 'That conversation is in another channel' });

  return refreshImported(tx, member.orgId, input.id, await inOrder(tx, input.messages));
};

/**
 * Writes one conversation from an old inbox as it stood: its dates, status, assignee and every
 * message with who wrote it. Nothing is sent, announced or started: no reply goes out, no event,
 * notification or automation fires, and no reply clock starts. Only open inbox screens refresh.
 */
const importConversation = async (tx: Tx, member: PluginMember, input: ImportedConversation) => {
  // Locks the channel for the rest of the transaction, so its imports take turns.
  await channelFor(tx, member, input.channelId, { change: true });
  await lock(tx, `frontline-import:${member.orgId}:${input.id}`);

  const [same] = await summaryOf(tx, input.id);

  if (same) return { ...same, created: false, refreshed: await refreshOf(tx, member, input, same) };

  const integrationId = await integrationOf(tx, member, input);

  const written = await inOrder(tx, input.messages);

  const shown = written.filter((message) => !message.internal);
  const last = shown.at(-1);
  // A bot's reply counts too, with no member to name.
  const firstReply = shown.find((message) => message.from === 'team');

  const participantIds = [
    ...new Set(written.flatMap((message) => (message.from === 'team' && message.userId) || [])),
  ];

  const lastMessageAt = last?.createdAt ?? input.createdAt;
  const resolvedAt = input.resolvedAt === undefined ? lastMessageAt : input.resolvedAt;

  const [conversation] = await tx
    .insert(conversations)
    .values({
      id: input.id,
      orgId: member.orgId,
      channelId: input.channelId,
      integrationId,
      customerId: input.customerId,
      status: input.status,
      operator: participantIds.length > 0 || input.assigneeId ? 'person' : 'bot',
      assigneeId: input.assigneeId,
      assignedAt: input.assigneeId ? input.createdAt : null,
      participantIds,
      mentionedUserIds: [...new Set(written.flatMap((message) => message.mentionedUserIds))],
      // Past history: the members who worked it read it, so it doesn't show as new to them.
      readBy: [...new Set([...participantIds, ...(input.assigneeId ? [input.assigneeId] : [])])],
      content: last?.content ?? '',
      messageCount: shown.length,
      // History awaits no answer: it stays out of the Awaiting response queue.
      customerRespondedLast: false,
      lastMessageAt,
      firstRespondedAt: firstReply?.createdAt ?? null,
      firstRespondedBy: firstReply?.userId ?? null,
      resolvedAt: input.status === 'resolved' ? resolvedAt : null,
      createdAt: input.createdAt,
      updatedAt: lastMessageAt,
    })
    .onConflictDoNothing({ target: conversations.id })
    .returning({ id: conversations.id });

  // Another organisation's conversation has the id: row-level security hid it above.
  if (!conversation)
    throw new ORPCError('CONFLICT', { message: 'A conversation with this id exists already' });

  if (written.length > 0) {
    try {
      await tx.insert(messages).values(
        written.map(({ from, ...message }) => ({
          ...message,
          orgId: member.orgId,
          conversationId: input.id,
          customerId: from === 'customer' ? input.customerId : null,
          userId: from === 'team' ? message.userId : null,
          deliveryStatus: from === 'team' && !message.internal ? ('sent' as const) : null,
          queuedAt: message.createdAt,
        })),
      );
    } catch (error) {
      if (uniqueViolation(error))
        throw new ORPCError('CONFLICT', {
          message: 'A message with one of these ids exists already',
        });

      throw error;
    }
  }

  await signalMembers(tx, member.orgId, [input.id]);

  return {
    id: input.id,
    channelId: input.channelId,
    integrationId,
    messageCount: shown.length,
    created: true,
    refreshed: 0,
  };
};

const importOne = writesWithCore(
  PERMISSIONS.conversationImport,
  ImportedConversation,
  customerKnown,
)
  .route({
    summary:
      'Import one conversation from an old inbox with its messages and dates, sending nothing; idempotent by id, and with refresh its messages are written again',
  })
  .output(Imported)
  .handler(({ input, context: { tx, member } }) => importConversation(tx, member, input));

export const importProcedures = { import: importOne };

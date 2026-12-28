import { ORPCError } from '@orpc/server';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { writes } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { ADAPTERS } from './adapters.ts';
import { clearDraft } from './agentDrafts.ts';
import { takeOver } from './assign.ts';
import { postMessage } from './post.ts';
import { conversationsFor } from './shared.ts';

/** What the customer reads over a forwarded message's text. */
const FORWARDED = '↪ Forwarded';

/** The provider's ids of a reply's parts, when it went out as several messages. */
const Parts = z.object({ parts: z.array(z.string()).min(2) });

type Source = Pick<typeof messages.$inferSelect, 'conversationId' | 'externalId' | 'providerData'>;

/**
 * The message as its provider names it, when the provider forwards its own messages and both
 * conversations go through one account, which can read it there; null to send its text and files.
 * A reply that went out as several messages goes as text, since the provider forwards only one.
 */
const nativeForward = async (tx: Tx, source: Source, destinationId: string) => {
  const threads = await tx
    .select({
      id: conversations.id,
      threadId: conversations.externalId,
      kind: integrations.kind,
      accountId: integrations.accountId,
    })
    .from(conversations)
    .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
    .where(inArray(conversations.id, [source.conversationId, destinationId]));

  const from = threads.find(({ id }) => id === source.conversationId);
  const to = threads.find(({ id }) => id === destinationId);

  if (
    !from?.threadId ||
    !from.accountId ||
    from.accountId !== to?.accountId ||
    !source.externalId ||
    !ADAPTERS.get(from.kind)?.forwards ||
    Parts.safeParse(source.providerData).success
  )
    return null;

  return { threadId: from.threadId, messageId: source.externalId };
};

/**
 * Sends a message of one conversation to another's customer as a reply, under the member's own
 * note. A team's internal note stays with the team.
 */
const forward = writes(PERMISSIONS.inboxView)
  .route({
    summary: "Forward a message to another conversation's customer, with an optional note over it",
  })
  .input(
    z.object({
      id: z.string(),
      conversationId: z.string(),
      note: z.string().trim().max(2000).default(''),
    }),
  )
  .output(z.object({ id: z.string() }))
  .handler(async ({ input, context: { tx, member } }) => {
    const [source] = await tx.select().from(messages).where(eq(messages.id, input.id));

    if (!source) throw new ORPCError('NOT_FOUND', { message: 'No such message' });

    if (source.conversationId === input.conversationId)
      throw new ORPCError('BAD_REQUEST', { message: 'Pick another conversation' });

    const seen = await conversationsFor(tx, member, [source.conversationId, input.conversationId]);
    const destination = seen.find(({ id }) => id === input.conversationId);

    if (!destination) throw new ORPCError('NOT_FOUND', { message: 'No such conversation' });

    if (source.internal)
      throw new ORPCError('BAD_REQUEST', { message: 'An internal note stays with the team' });

    // A message forwarded on says so once.
    const text = source.content.startsWith(`${FORWARDED}\n`)
      ? source.content.slice(FORWARDED.length + 1)
      : source.content;

    if (!text && source.attachments.length === 0)
      throw new ORPCError('BAD_REQUEST', {
        message: 'The message has no text or files to forward',
      });

    const native = await nativeForward(tx, source, destination.id);

    await takeOver(tx, [destination.id]);
    // The member answered, so a shadow agent's draft has had its turn.
    await clearDraft(tx, destination.id);

    return postMessage(tx, member, destination, {
      content: [input.note, FORWARDED, text].filter(Boolean).join('\n'),
      attachments: source.attachments,
      internal: false,
      mentionedUserIds: [],
      replyToId: null,
      providerData: native ? { forward: { ...native, note: input.note } } : undefined,
    });
  });

export const forwardProcedures = { forward };

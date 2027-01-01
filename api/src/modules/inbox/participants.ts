import { and, desc, eq, max } from 'drizzle-orm';
import { z } from 'zod';
import { customerLinks, messages } from '#/db/inbox.ts';
import { reads } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { conversationById } from './shared.ts';

/** How many people `@` lists. */
const LISTED = 100;

/**
 * The customers who wrote in a conversation, the latest first, whom a reply can mention: a
 * channel or thread has several. Only those the provider still knows by an id.
 */
const participants = reads(PERMISSIONS.inboxView)
  .route({ summary: 'List the customers who wrote in a conversation, the latest first' })
  .input(z.object({ id: z.string() }))
  .output(z.object({ participants: z.array(z.object({ customerId: z.string() })) }))
  .handler(async ({ input, context: { tx, member } }) => {
    const { kind } = await conversationById(tx, member, input.id);

    return {
      participants: await tx
        .select({ customerId: customerLinks.customerId })
        .from(messages)
        .innerJoin(
          customerLinks,
          and(eq(customerLinks.customerId, messages.customerId), eq(customerLinks.source, kind)),
        )
        .where(eq(messages.conversationId, input.id))
        .groupBy(customerLinks.customerId)
        .orderBy(desc(max(messages.createdAt)))
        .limit(LISTED),
    };
  });

export const participantProcedures = { participants };

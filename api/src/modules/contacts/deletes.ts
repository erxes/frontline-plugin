import type { DeliveredEvent } from '@erxes/plugin-sdk';
import { eq } from 'drizzle-orm';
import { withOrg } from '#/db/client.ts';
import { customerLinks } from '#/db/inbox.ts';
import { ticketComments } from '#/db/ticketComments.ts';

export const DELETE_EVENTS = ['core.customer.deleted'] as const;

/**
 * Forgets the addresses that named a customer core deleted: a phone number, a Facebook sender, a
 * Telegram chat. The next call or message from one finds or makes its customer again, rather than
 * landing on one nobody can open. What they wrote on public tickets no longer shows their name. Conversations and calls keep the customer they were with. A
 * customer core restores is found again by its phone or email.
 */
export const forgetDeleted = async (event: DeliveredEvent) => {
  const { type, subjectId } = event.data;

  if (type !== 'core.customer.deleted' || !subjectId) return 0;

  const forgotten = await withOrg(event.organizationId, async (tx) => {
    await tx
      .update(ticketComments)
      .set({ customerName: null })
      .where(eq(ticketComments.customerId, subjectId));

    return tx
      .delete(customerLinks)
      .where(eq(customerLinks.customerId, subjectId))
      .returning({ source: customerLinks.source });
  });

  return forgotten.length;
};

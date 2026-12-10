import { ORPCError } from '@orpc/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { calls } from '#/db/calls.ts';
import { conversations, messages } from '#/db/inbox.ts';
import { writes } from '#/orpc.ts';
import { signalCalls } from '../integrations/providers/call/record.ts';
import { signalConversations } from '../inbox/shared.ts';
import { Call, callRows, theirCall } from './calls.ts';

/**
 * Confirms or switches which of the customers sharing the caller's number the call is with, as
 * the old CallPro inbox let a member: the call, its conversation and what the caller said in it
 * go to that customer. Only one of the call's `sharedCustomerIds`.
 */
const setCustomer = writes(PERMISSIONS.callView)
  .route({ summary: 'Pick which of the customers sharing the number a call of yours is with' })
  .input(z.object({ id: z.string(), customerId: z.string() }))
  .output(Call)
  .handler(async ({ input, context: { tx, member } }) => {
    const theirs = and(eq(calls.id, input.id), theirCall(tx, member));
    const [found] = await callRows(tx).where(theirs);

    if (!found) throw new ORPCError('NOT_FOUND', { message: 'No such call' });

    if (!found.sharedCustomerIds.includes(input.customerId))
      throw new ORPCError('BAD_REQUEST', {
        message: 'Pick one of the customers with the caller’s number',
      });

    if (found.customerId !== input.customerId) {
      await tx.update(calls).set({ customerId: input.customerId }).where(eq(calls.id, found.id));
      await tx
        .update(conversations)
        .set({ customerId: input.customerId })
        .where(eq(conversations.id, found.conversationId));
      await tx
        .update(messages)
        .set({ customerId: input.customerId })
        .where(
          and(
            eq(messages.conversationId, found.conversationId),
            eq(messages.customerId, found.customerId),
          ),
        );
      await signalConversations(tx, member.orgId, [
        { id: found.conversationId, customerId: input.customerId },
      ]);
      await signalCalls(tx, member.orgId);
    }

    const [changed] = await callRows(tx).where(theirs);

    return changed ?? found;
  });

export const callCustomerProcedures = { setCustomer };

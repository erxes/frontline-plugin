import { ORPCError } from '@orpc/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { integrations } from '#/db/inbox.ts';
import { reads, writes } from '#/orpc.ts';
import { sourcesOf } from '../agents/agents.ts';
import { ADAPTERS } from './adapters.ts';
import { holdConnection } from './shownIn.ts';
import { integrationFor } from './integrations.ts';

const reviewAgent = reads(PERMISSIONS.channelView)
  .route({ summary: 'Review the sources of an agent before it answers this integration' })
  .input(z.object({ id: z.string(), agentId: z.string() }))
  .output(
    z.object({
      name: z.string(),
      web: z.boolean(),
      sources: z.array(z.string()),
      reviewed: z.string(),
    }),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    await integrationFor(tx, member, input.id);

    return sourcesOf(tx, input.agentId);
  });

/**
 * The agent that answers the integration's conversations while the bot has them, or none with
 * null, for a member who may change it.
 */
const setAgent = writes(PERMISSIONS.channelView)
  .route({
    summary:
      "Pick the AI agent that answers an integration's conversations while the bot has them, or none, and how long a customer waits on a person before it answers again",
  })
  .input(
    z
      .object({
        id: z.string(),
        agentId: z.string().min(1).nullable().optional(),
        reviewed: z.string().optional(),
        /** Minutes a customer waits on a person before the agent answers again; null never. */
        takeBackMinutes: z.number().int().min(5).max(43_200).nullable().optional(),
      })
      .refine(
        (input) => input.agentId !== undefined || input.takeBackMinutes !== undefined,
        'Send agentId, takeBackMinutes or both',
      ),
  )
  .output(
    z.object({
      id: z.string(),
      agentId: z.string().nullable(),
      takeBackMinutes: z.number().nullable(),
    }),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    const row = await integrationFor(tx, member, input.id);

    // A kind that takes notes only, such as calls, has no one at the other end to answer.
    if (ADAPTERS.get(row.kind)?.notesOnly)
      throw new ORPCError('BAD_REQUEST', {
        message: 'An agent answers chats and email, not calls or imported history',
      });

    if (input.agentId && (await sourcesOf(tx, input.agentId)).reviewed !== input.reviewed)
      throw new ORPCError('CONFLICT', {
        message: 'Review the current agent sources before enabling answers.',
      });

    const [saved] = await tx
      .update(integrations)
      .set({ agentId: input.agentId, agentTakeBackMinutes: input.takeBackMinutes })
      .where(and(eq(integrations.id, input.id), holdConnection))
      .returning({
        id: integrations.id,
        agentId: integrations.agentId,
        takeBackMinutes: integrations.agentTakeBackMinutes,
      });

    if (!saved) throw new ORPCError('NOT_FOUND');

    return saved;
  });

export const integrationAgentProcedures = { reviewAgent, setAgent };

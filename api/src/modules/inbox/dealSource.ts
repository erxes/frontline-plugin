import { bearerOf, verifyPluginCall } from '@erxes/plugin-sdk';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { signedByCore } from '#/config.ts';
import { reads } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { verifiedBy } from '../fail.ts';
import { readToken, signToken } from '../tokens.ts';
import { conversationById } from './shared.ts';

const Source = z.object({ orgId: z.string(), conversationId: z.string() });

/** Sales requests a fresh receipt as the member when they submit the draft. */
export const dealSource = reads(PERMISSIONS.inboxView)
  .route({ summary: 'Confirm conversation access for a Sales deal' })
  .input(z.object({ id: z.string() }))
  .output(z.object({ conversationProof: z.string() }))
  .handler(async ({ input, context: { member, tx } }) => {
    const { id } = await conversationById(tx, member, input.id);

    return {
      conversationProof: await signToken(
        'deal source',
        { orgId: member.orgId, conversationId: id },
        '1m',
        member.userId,
      ),
    };
  });

const Check = z.object({ proof: z.string().max(2048), userId: z.string().min(1) });

/** Only Sales can redeem the receipt, for the same organisation and member. */
export const verifyDealSource: RequestHandler = async (req, res) => {
  const call = await verifiedBy(res, 'deal source', 'Only Sales can verify a deal source', () =>
    verifyPluginCall(bearerOf(req.headers.authorization) ?? '', signedByCore),
  );

  if (!call) return;
  const input = Check.safeParse(req.body);

  if (call.plugin !== 'sales' || !call.can(PERMISSIONS.inboxView) || !input.success) {
    res.status(403).json({ message: 'Invalid deal source' });

    return;
  }

  const source = await readToken('deal source', input.data.proof, Source, input.data.userId);

  if (!source || source.orgId !== call.orgId) {
    res.status(403).json({ message: 'Invalid deal source' });

    return;
  }

  res.json({ conversationId: source.conversationId });
};

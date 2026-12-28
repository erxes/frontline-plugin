import { ORPCError } from '@orpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '#/db/client.ts';
import { messages } from '#/db/inbox.ts';

export const ReplyOptions = z.object({
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  replyButtons: z.array(z.string().trim().min(1).max(20)).min(1).max(3).optional(),
});

export const replyOptions = (
  input: z.output<typeof ReplyOptions> & { internal: boolean },
  content: string,
) => {
  const { latitude, longitude, replyButtons } = input;

  if (latitude === undefined && longitude === undefined && !replyButtons) return;

  if (
    input.internal ||
    (latitude === undefined) !== (longitude === undefined) ||
    (replyButtons &&
      (latitude !== undefined ||
        !content ||
        content.length > 1024 ||
        new Set(replyButtons).size !== replyButtons.length)) ||
    (latitude !== undefined && content.length > 256)
  )
    throw new ORPCError('BAD_REQUEST', {
      message: 'Send a location or up to three distinct reply buttons with a short message.',
    });

  return { latitude, longitude, replyButtons };
};

/** A WhatsApp template goes out as Meta approved it, and a poll's question has votes on it. */
export const refuseFixed = async (tx: Tx, messageId: string) => {
  const [sent] = await tx
    .select({ providerData: messages.providerData, blocks: messages.blocks })
    .from(messages)
    .where(eq(messages.id, messageId));

  if (sent?.providerData?.template)
    throw new ORPCError('BAD_REQUEST', { message: 'A sent template cannot be edited' });

  if (sent?.blocks.some((block) => block.kind === 'poll'))
    throw new ORPCError('BAD_REQUEST', { message: 'A sent poll cannot be edited' });
};

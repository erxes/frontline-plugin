import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '#/db/client.ts';
import { messages } from '#/db/inbox.ts';

/**
 * Whether a message of conversation `id` offered the button or quick reply that sends `payload`.
 * Only an automation's reply offers one (`db/blocks.ts`), so that automation answers the tap.
 */
export const offeredHere = async (tx: Tx, id: string, payload: string) => {
  const [offered] = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, id),
        sql`jsonb_path_exists(${messages.blocks}, '$[*].*[*] ? (@.payload == $payload)', ${JSON.stringify({ payload })}::jsonb)`,
      ),
    )
    .limit(1);

  return offered !== undefined;
};

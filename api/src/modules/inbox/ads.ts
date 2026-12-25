import { asc, eq } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { conversationAds } from '#/db/meta.ts';
import { reads } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { conversationById } from './shared.ts';

const { id, messageId, openedAt, adId, title, body, url, pictureUrl } =
  createSelectSchema(conversationAds).shape;

const ConversationAd = z.object({
  id,
  messageId,
  openedAt,
  adId,
  title,
  body,
  url,
  pictureUrl,
});

/** The ads that brought the customer to a conversation, the first one first. */
const ads = reads(PERMISSIONS.inboxView)
  .route({ summary: 'List the ads that brought the customer to a conversation, oldest first' })
  .input(z.object({ conversationId: z.string() }))
  .output(z.array(ConversationAd))
  .handler(async ({ input, context: { tx, member } }) => {
    await conversationById(tx, member, input.conversationId);

    return tx
      .select()
      .from(conversationAds)
      .where(eq(conversationAds.conversationId, input.conversationId))
      .orderBy(asc(conversationAds.openedAt))
      .limit(100);
  });

export const conversationAdProcedures = { ads };

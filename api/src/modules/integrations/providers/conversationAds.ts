import type { PluginJobDelivery } from '@erxes/core-contract';
import { enqueueJob } from '@erxes/plugin-sdk';
import { and, between, eq } from 'drizzle-orm';
import { z } from 'zod';
import { JOBS } from '#/core.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversationAds, metaReferrals as clicks } from '#/db/meta.ts';
import { logger } from '#/logger.ts';
import { FileRefused } from '#/modules/files.ts';
import { signalMembers } from '../../inbox/shared.ts';
import type { AccountRow, KeptMessage } from '../provider.ts';
import { activeIntegrationOf } from '../store.ts';
import { downloadMeta, storeMetaBlob } from './metaFiles.ts';
import { adFields, type Click, validTime } from './metaReferrals.ts';

/** How long after a click the customer's first message still counts as brought by the ad. */
const DAY = 86_400_000;

/** The sender's last click in the day before `timestamp`, which came in a delivery of its own. */
const clickBefore = async (tx: Tx, row: AccountRow, senderId: string, timestamp: number) => {
  const integrationId = await activeIntegrationOf(tx, row);

  if (!integrationId) return;

  const [click] = await tx
    .select({ ...adFields, openedAt: clicks.openedAt })
    .from(clicks)
    .where(
      and(
        eq(clicks.integrationId, integrationId),
        eq(clicks.senderId, senderId),
        between(clicks.openedAt, new Date(timestamp - DAY), new Date(timestamp)),
      ),
    );

  if (!click) return;

  const { openedAt, ...ad } = click;

  return { ad, timestamp: openedAt.getTime() };
};

/**
 * Keeps with the conversation the ad that brought the customer's new message: `click`, from the
 * message or earlier in its delivery, else their last one. Each click is kept once, by its moment.
 */
export const keepAd =
  (row: AccountRow, senderId: string, timestamp: number, click: Click | undefined) =>
  async (tx: Tx, message: KeptMessage) => {
    if (!validTime(timestamp)) return;

    const opened = click ?? (await clickBefore(tx, row, senderId, timestamp));

    if (!opened) return;

    const { postId: _postId, sourcePictureUrl: url, ...ad } = opened.ad;

    const [kept] = await tx
      .insert(conversationAds)
      .values({
        ...ad,
        orgId: message.orgId,
        conversationId: message.conversationId,
        messageId: message.id,
        openedAt: new Date(opened.timestamp),
      })
      .onConflictDoNothing()
      .returning({ id: conversationAds.id });

    if (kept && url)
      await enqueueJob(tx, {
        orgId: message.orgId,
        name: JOBS.adPicture.name,
        payload: { id: kept.id, url },
      });
  };

const Payload = z.object({ id: z.string(), url: z.string() });

/** Copies an ad's picture from Meta's CDN to core's storage, since Meta's link expires. */
export const copyAdPicture = async (job: PluginJobDelivery) => {
  const { id, url } = Payload.parse(job.payload);

  const [ad] = await withOrg(job.orgId, (tx) =>
    tx
      .select({ pictureUrl: conversationAds.pictureUrl })
      .from(conversationAds)
      .where(eq(conversationAds.id, id)),
  );

  if (!ad || ad.pictureUrl) return;

  try {
    const blob = await downloadMeta(url);

    if (!blob.type.startsWith('image/')) throw new FileRefused(`Meta sent ${blob.type}`);

    const { url: pictureUrl } = await storeMetaBlob(job.orgId, url, 'ad', blob);

    await withOrg(job.orgId, async (tx) => {
      const [kept] = await tx
        .update(conversationAds)
        .set({ pictureUrl })
        .where(eq(conversationAds.id, id))
        .returning({ conversationId: conversationAds.conversationId });

      if (kept) await signalMembers(tx, job.orgId, [kept.conversationId]);
    });
  } catch (error) {
    if (!(error instanceof FileRefused)) throw error;

    logger.warn({ err: error, conversationAdId: id }, 'ad picture not copied');
  }
};

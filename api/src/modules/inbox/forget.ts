import type { PluginJobDelivery } from '@erxes/core-contract';
import { enqueueJob } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import type { SQL } from 'drizzle-orm';
import pLimit from 'p-limit';
import { z } from 'zod';
import { PLUGIN } from '#/config.ts';
import { CONVERSATION_TIMELINE, core, JOBS } from '#/core.ts';
import type { Tx } from '#/db/client.ts';
import { conversations } from '#/db/inbox.ts';
import { inOrder } from '../integrations/provider.ts';

/** Conversations one job forgets. */
const BATCH = 100;

/** Timelines a job reads at once. */
const TIMELINES_AT_ONCE = 4;

/**
 * Called in the transaction that deletes the conversations `which` picks, before it does: jobs
 * take their entries off core's timelines, where "Open" would find no conversation.
 */
export const forgetConversations = async (tx: Tx, orgId: string, which: SQL) => {
  const rows = await tx
    .select({ id: conversations.id, customerId: conversations.customerId })
    .from(conversations)
    .where(which);

  const batches = Array.from({ length: Math.ceil(rows.length / BATCH) }, (_, at) =>
    rows.slice(at * BATCH, at * BATCH + BATCH),
  );

  await inOrder(batches, (batch) =>
    enqueueJob(tx, { orgId, name: JOBS.forget.name, payload: { conversations: batch } }),
  );
};

const Forget = z.object({
  conversations: z.array(z.object({ id: z.string(), customerId: z.string() })).max(BATCH),
});

/** A timeline core no longer has, or an entry already removed, leaves nothing to do. */
const unlessGone = (error: unknown) => {
  if (error instanceof ORPCError && error.code === 'NOT_FOUND') return null;

  throw error;
};

type Timeline = { targetType: string; targetId: string };

/** The ids of frontline's entries about any of `ids` on the timeline, from `cursor` on. */
const entriesAbout = async (
  orgId: string,
  timeline: Timeline,
  ids: Set<string>,
  cursor?: string,
): Promise<string[]> => {
  const page = await core
    .forOrg(orgId)
    .activities.list({ ...timeline, source: PLUGIN, limit: 100, cursor })
    .catch(unlessGone);

  if (!page) return [];

  const found = page.data
    .filter((entry) => entry.entityType === CONVERSATION_TIMELINE && ids.has(entry.entityId ?? ''))
    .map((entry) => entry.id);

  const next = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;

  return next ? [...found, ...(await entriesAbout(orgId, timeline, ids, next))] : found;
};

/** Takes deleted conversations' entries off their own timelines and their customers'. */
export const forgetTimelines = async (job: PluginJobDelivery) => {
  const gone = Forget.parse(job.payload).conversations;
  const ids = new Set(gone.map((row) => row.id));
  const activities = core.forOrg(job.orgId).activities;
  const limit = pLimit(TIMELINES_AT_ONCE);

  const timelines: Timeline[] = [
    ...[...ids].map((id) => ({ targetType: CONVERSATION_TIMELINE, targetId: id })),
    ...[...new Set(gone.map((row) => row.customerId))].map((id) => ({
      targetType: 'customer',
      targetId: id,
    })),
  ];

  await Promise.all(
    timelines.map((timeline) =>
      limit(async () => {
        const found = await entriesAbout(job.orgId, timeline, ids);

        await Promise.all(found.map((id) => activities.remove({ id }).catch(unlessGone)));
      }),
    ),
  );
};

import type { PluginJobDelivery } from '@erxes/core-contract';
import { enqueueJob } from '@erxes/plugin-sdk';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { JOBS } from '#/core.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import type { StoredFile } from '#/db/table.ts';
import { logger } from '#/logger.ts';
import { downloadFile, FileRefused, storeFile } from '#/modules/files.ts';
import { AccountRefused, inOrder } from '../provider.ts';
import { ProviderRefused } from '../providerApi.ts';
import { openSecret } from '../secrets.ts';
import { graph, Secret } from './metaGraph.ts';

/** Meta's CDNs, which hold the files people send for as long as their signed links last. */
const META_CDN = /(^|\.)(fbcdn\.net|fbsbx\.com|cdninstagram\.com)$/;

const onMetaCdn = ({ url }: StoredFile) => {
  const at = URL.parse(url);

  return at?.protocol === 'https:' && META_CDN.test(at.hostname);
};

/** Drops any signed query string a Meta import left in a stored file name. */
const cleanName = (name: string) => name.split('?')[0] || name;

/** The file name the link ends in, such as `photo.jpg`, else the cleaned name Meta gave the file. */
const nameOf = (file: StoredFile) => {
  try {
    const name = decodeURIComponent(URL.parse(file.url)?.pathname.split('/').at(-1) ?? '');

    return /.+\.\w+$/.test(name) ? name : cleanName(file.name);
  } catch {
    return cleanName(file.name);
  }
};

const SHARED_POST = /^(ig_)?(post|reel|share)$/;

const captionOf = ({ name, type = '' }: StoredFile) =>
  SHARED_POST.test(type) && name !== type ? { caption: name } : {};

/**
 * Has a job copy the message's files on Meta's CDN to core's storage once it is kept, since
 * Meta's signed links expire. Until the copy lands the links work. None for a message without.
 */
export const copiesOf = (attachments: StoredFile[]) =>
  attachments.some(onMetaCdn)
    ? (tx: Tx, message: { id: string; orgId: string }) =>
        enqueueJob(tx, {
          orgId: message.orgId,
          name: JOBS.metaFiles.name,
          payload: { messageId: message.id },
        })
    : undefined;

/**
 * Queues a resumable backfill of historical Meta CDN files for a connected Meta account, only
 * when that account actually has messages whose attachments still point at Meta's CDN.
 */
export const queueMetaBackfill = async (
  tx: Tx,
  orgId: string,
  accountId: string,
  dedupeKey?: string,
) => {
  const [pending] = await tx
    .select({ id: messages.id })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
    .innerJoin(
      integrationAccounts,
      and(connectedAccount, eq(integrationAccounts.id, integrations.accountId)),
    )
    .where(
      and(
        sql`${integrations.config} ->> 'accountId' = ${accountId}`,
        sql`${messages.attachments}::text ~ ${META_CDN_PATTERN}`,
      ),
    )
    .limit(1);

  if (!pending) return;

  await enqueueJob(tx, {
    orgId,
    name: JOBS.metaFiles.name,
    payload: { accountId },
    ...(dedupeKey ? { dedupeKey } : {}),
  });
};

const downloadMeta = async (url: string) => {
  if (!onMetaCdn({ url, name: '' })) throw new FileRefused(`Refused non-Meta attachment URL`);

  return downloadFile(url, 'Meta');
};

const storeMetaBlob = async (orgId: string, url: string, fallbackName: string, blob: Blob) =>
  storeFile(orgId, {
    name: nameOf({ url, name: fallbackName }),
    contentType: blob.type || 'application/octet-stream',
    bytes: await blob.bytes(),
  });

export const GraphAttachments = z.object({
  attachments: z
    .object({
      data: z.array(
        z.object({
          name: z.string().optional(),
          file_url: z.string().optional(),
          image_data: z.object({ url: z.string() }).optional(),
          video_data: z.object({ url: z.string() }).optional(),
        }),
      ),
    })
    .optional(),
});

type FreshAttachment = { url: string; name: string };

/** A message's files as Graph gives them, at their signed links on Meta's CDN. */
export const graphFilesOf = ({ attachments }: z.infer<typeof GraphAttachments>) =>
  (attachments?.data ?? []).flatMap((item): FreshAttachment[] => {
    const url = item.image_data?.url ?? item.video_data?.url ?? item.file_url;

    return url && onMetaCdn({ url, name: '' })
      ? [{ url, name: cleanName(item.name ?? 'attachment') }]
      : [];
  });

/**
 * Asks Meta's Graph API for fresh signed attachment URLs on a message whose stored CDN links
 * expired. Returns an empty list if Meta refuses (for instance an expired 24-hour story mention).
 */
const freshAttachmentsOf = async (
  orgId: string,
  externalId: string,
  secret: string,
): Promise<FreshAttachment[]> => {
  try {
    const { pageToken } = openSecret(orgId, secret, Secret);

    const raw = await graph(encodeURIComponent(externalId), pageToken, {
      query: { fields: 'attachments{file_url,image_data,video_data,name}' },
    });

    const parsed = GraphAttachments.safeParse(raw);

    return parsed.success ? graphFilesOf(parsed.data) : [];
  } catch (error) {
    if (error instanceof ProviderRefused || error instanceof AccountRefused) {
      logger.warn({ err: error, externalId }, 'Meta refused attachment refresh');

      return [];
    }

    throw error;
  }
};

/** Picks an unused refreshed attachment matching `file` (by cleaned name, else by position). */
const matchFresh = (
  fresh: FreshAttachment[],
  used: Set<number>,
  file: StoredFile,
  index: number,
  total: number,
) => {
  const target = nameOf(file);

  const byName = fresh.findIndex(
    (item, idx) => !used.has(idx) && (cleanName(item.name) === target || nameOf(item) === target),
  );

  if (byName !== -1) {
    used.add(byName);

    return fresh[byName];
  }

  if (fresh.length === total && !used.has(index)) {
    used.add(index);

    return fresh[index];
  }

  return undefined;
};

/** How many historical Meta CDN messages one backfill page queues before handing off to the next. */
const BACKFILL_PAGE = 25;

const META_CDN_PATTERN = 'fbcdn\\.net|fbsbx\\.com|cdninstagram\\.com';

const backfillAccount = async (orgId: string, accountId: string, after?: string) => {
  const ids = await withOrg(orgId, async (tx) => {
    const rows = await tx
      .select({ id: messages.id })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
      .innerJoin(
        integrationAccounts,
        and(connectedAccount, eq(integrationAccounts.id, integrations.accountId)),
      )
      .where(
        and(
          sql`${integrations.config} ->> 'accountId' = ${accountId}`,
          sql`${messages.attachments}::text ~ ${META_CDN_PATTERN}`,
          after ? gt(messages.id, after) : undefined,
        ),
      )
      .orderBy(asc(messages.id))
      .limit(BACKFILL_PAGE);

    await inOrder(rows, ({ id }) =>
      enqueueJob(tx, {
        orgId,
        name: JOBS.metaFiles.name,
        payload: { messageId: id },
        dedupeKey: `meta-files:${id}`,
      }),
    );

    const last = rows.at(-1);

    if (rows.length === BACKFILL_PAGE && last)
      await enqueueJob(tx, {
        orgId,
        name: JOBS.metaFiles.name,
        payload: { accountId, after: last.id },
        dedupeKey: `meta-backfill:${accountId}:${last.id}`,
      });

    return rows.length;
  });

  return { queued: ids };
};

const Payload = z.union([
  z.object({ messageId: z.string() }),
  z.object({ accountId: z.string(), after: z.string().optional() }),
]);

/**
 * Copies a message's files from Meta's CDN to core's storage and points the message at each copy
 * as it lands, so a retry starts where the last try stopped. When a stored link has expired and
 * the message's Meta account is healthy, refreshes signed links through the Graph API first.
 * With `{ accountId }`, queues a resumable backfill of existing Meta CDN messages on that account.
 */
export const copyMetaFiles = async (job: PluginJobDelivery) => {
  const parsed = Payload.parse(job.payload);

  if ('accountId' in parsed) {
    await backfillAccount(job.orgId, parsed.accountId, parsed.after);

    return;
  }

  const { messageId } = parsed;

  const [found] = await withOrg(job.orgId, (tx) =>
    tx
      .select({
        attachments: messages.attachments,
        externalId: messages.externalId,
        accountStatus: integrationAccounts.status,
        accountSecret: integrationAccounts.secret,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
      .innerJoin(
        integrationAccounts,
        and(connectedAccount, eq(integrationAccounts.id, integrations.accountId)),
      )
      .where(eq(messages.id, messageId)),
  );

  let attachments = found?.attachments ?? [];
  const metaFiles = attachments.filter(onMetaCdn);

  if (metaFiles.length === 0) return;

  // Fetched once on demand if any link on the message has already expired.
  let refreshed: FreshAttachment[] | undefined;
  const usedFresh = new Set<number>();

  const loadRefreshed = async () => {
    if (refreshed !== undefined) return refreshed;

    refreshed =
      found?.externalId && found.accountStatus === 'healthy' && found.accountSecret
        ? await freshAttachmentsOf(job.orgId, found.externalId, found.accountSecret)
        : [];

    return refreshed;
  };

  await inOrder(
    metaFiles.map((file, index) => ({ file, index })),
    async ({ file, index }) => {
      let sourceUrl = file.url;
      let sourceName = file.name;

      const blob = await downloadMeta(file.url).catch(async (error: unknown) => {
        if (!(error instanceof FileRefused)) throw error;

        const fresh = matchFresh(await loadRefreshed(), usedFresh, file, index, metaFiles.length);

        if (fresh) {
          const retried = await downloadMeta(fresh.url).catch((retryError: unknown) => {
            if (!(retryError instanceof FileRefused)) throw retryError;

            return null;
          });

          if (retried) {
            sourceUrl = fresh.url;
            sourceName = fresh.name;

            return retried;
          }
        }

        logger.warn({ err: error, messageId, file: cleanName(file.name) }, 'Meta file not copied');

        return null;
      });

      if (!blob) return;

      const copy = await storeMetaBlob(job.orgId, sourceUrl, sourceName, blob).catch(
        (error: unknown) => {
          if (!(error instanceof FileRefused)) throw error;

          logger.warn({ err: error, messageId, file: cleanName(sourceName) }, 'Meta file refused');

          return null;
        },
      );

      if (!copy) return;

      attachments = attachments.map((kept) =>
        kept === file ? { ...copy, ...captionOf(file) } : kept,
      );

      await withOrg(job.orgId, (tx) =>
        tx.update(messages).set({ attachments }).where(eq(messages.id, messageId)),
      );
    },
  );
};

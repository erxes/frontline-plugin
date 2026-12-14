import { eq, sql } from 'drizzle-orm';
import { config } from '#/config.ts';
import type { Tx } from '#/db/client.ts';
import type { MetaProvider } from '#/db/meta.ts';
import { publicKeys } from '#/db/public.ts';
import { providerApi, ProviderRefused } from '../providerApi.ts';
import { metaKey } from '../store.ts';

/** Meta routes belong to the install, even when a page moves between organisations. */
export const holdMetaRoutes = (tx: Tx, keys: string[]) =>
  tx.execute(sql`
    select pg_advisory_xact_lock(hashtextextended('frontline-meta:' || key, 0))
    from unnest(${sql.param(keys)}::text[]) as key order by key
  `);

/**
 * meta-relay forwards Meta's deliveries for a page to every install that routed it, so frontline
 * and an older erxes install can share one Meta app on the same pages. It routes by the ids
 * Meta's `entry[].id` carries: the page id under `facebook`, the Instagram account id under
 * `instagram`, the same ids `metaKey` stores.
 */
const relayApi = providerApi({ name: 'The Meta relay', timeout: 15_000 });

const relayCall = (method: 'put' | 'delete', kind: MetaProvider, id: string) => {
  const relay = config.meta.relay;

  if (!relay) return null;

  return relayApi[method](`${relay.url}/v1/routes/${kind}/${encodeURIComponent(id)}`, {
    headers: { authorization: `Bearer ${relay.key}` },
    json: method === 'put' ? { url: `${config.publicUrl}/api/public/webhooks/meta` } : undefined,
  });
};

/** Has meta-relay send the page's or account's deliveries to frontline's webhook. */
export const routeThroughRelay = async (kind: MetaProvider, id: string) => {
  await relayCall('put', kind, id);
};

/**
 * Stops meta-relay sending the page's or account's deliveries here, unless another organisation
 * connected it since and still takes them. A route that is already gone counts as removed.
 */
export const unrouteFromRelay = async (tx: Tx, kind: MetaProvider, id: string) => {
  if (!config.meta.relay) return;

  const key = metaKey(kind, id);
  await holdMetaRoutes(tx, [key]);

  const [owner] = await tx
    .select({ key: publicKeys.key })
    .from(publicKeys)
    .where(eq(publicKeys.key, key));

  if (owner) return;

  await relayCall('delete', kind, id)?.catch((error: unknown) => {
    if (!(error instanceof ProviderRefused) || error.status !== 404) throw error;
  });
};

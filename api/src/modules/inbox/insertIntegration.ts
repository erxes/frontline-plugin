import { randomBytes } from 'node:crypto';
import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, asc, eq, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '#/db/client.ts';
import { integrations } from '#/db/inbox.ts';
import { publicKeys } from '#/db/public.ts';
import { channels } from '#/db/schema.ts';
import { Title } from '../fields.ts';
import type { Adapter } from './adapters.ts';

/** What a public key opens when it names an integration. */
export const INTEGRATION_KEY = 'integration';

/** A new integration of a channel. `config` is checked by the kind's adapter. */
export const NewIntegration = z.object({
  channelId: z.string(),
  kind: z.string(),
  name: Title,
  config: z.record(z.string(), z.unknown()).default({}),
});

/**
 * Inserts an integration with the key its embed or webhook carries, once the caller checked its
 * channel and its kind's config.
 */
export const insertIntegration = async (
  tx: Tx,
  by: Pick<PluginMember, 'orgId' | 'userId'>,
  input: z.output<typeof NewIntegration>,
) => {
  const [created] = await tx
    .insert(integrations)
    .values({ ...input, orgId: by.orgId, createdBy: by.userId })
    .returning({ id: integrations.id });

  if (!created) throw new ORPCError('INTERNAL_SERVER_ERROR');

  await tx.insert(publicKeys).values({
    key: randomBytes(32).toString('base64url'),
    orgOf: by.orgId,
    kind: INTEGRATION_KEY,
    targetId: created.id,
  });

  return created;
};

/**
 * The channel's integration of a kind Frontline makes itself (`managed` in `adapters.ts`): its
 * oldest, or a new one by `by`, made under a lock on the channel and kind so two first
 * conversations make one.
 */
export const managedIntegration = async (
  tx: Tx,
  by: Pick<PluginMember, 'orgId' | 'userId'>,
  channelId: string,
  adapter: Pick<Adapter, 'kind' | 'label'>,
) => {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`frontline-managed:${channelId}:${adapter.kind}`}, 0))`,
  );

  const [existing] = await tx
    .select({ id: integrations.id, isActive: integrations.isActive })
    .from(integrations)
    .where(and(eq(integrations.channelId, channelId), eq(integrations.kind, adapter.kind)))
    .orderBy(asc(integrations.createdAt), asc(integrations.id))
    .limit(1);

  if (existing) return existing;

  const created = await insertIntegration(tx, by, {
    channelId,
    kind: adapter.kind,
    name: adapter.label,
    config: {},
  });

  return { id: created.id, isActive: true };
};

/**
 * The channel `accountId` already takes conversations into, as an active integration, or as
 * any integration of `channelId`. An account serves one channel: the inbox routes what it
 * receives to its oldest active integration, so a second one would stay silent.
 */
export const channelServing = async (tx: Tx, accountId: string, channelId?: string) => {
  const [serving] = await tx
    .select({ id: channels.id, name: channels.name })
    .from(integrations)
    .innerJoin(channels, eq(channels.id, integrations.channelId))
    .where(
      and(
        sql`${integrations.config} ->> 'accountId' = ${accountId}`,
        or(
          eq(integrations.isActive, true),
          channelId ? eq(integrations.channelId, channelId) : undefined,
        ),
      ),
    )
    .limit(1);

  return serving;
};

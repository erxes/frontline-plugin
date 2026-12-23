import { randomBytes } from 'node:crypto';
import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, asc, eq, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '#/db/client.ts';
import { integrations } from '#/db/inbox.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { publicKeys } from '#/db/public.ts';
import { channels } from '#/db/schema.ts';
import { Title } from '../fields.ts';
import type { Adapter } from './adapters.ts';
import { ROUTES_ITSELF } from '../integrations/routing.ts';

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
 * The integration through which `accountId` of `kind` already serves `channelId`, read under a
 * lock on the account so two adds can't both pass. An account may serve several channels: its
 * oldest active integration receives its conversations, and they show in each (`shownIn.ts`), so
 * a second one in the same channel would add nothing. A phone line routes by queue instead
 * (`ROUTES_ITSELF`): its queues' channels come from its settings, so any active one serves.
 */
export const accountIn = async (
  tx: Tx,
  { accountId, kind, channelId }: { accountId: string; kind: string; channelId: string },
) => {
  const [account] = await tx
    .select({ provider: integrationAccounts.provider })
    .from(integrationAccounts)
    .where(and(connectedAccount, eq(integrationAccounts.id, accountId)))
    .for('update');

  if (account?.provider !== kind)
    throw new ORPCError('NOT_FOUND', { message: 'No such integration account' });

  const [serving] = await tx
    .select({ id: integrations.id, name: channels.name })
    .from(integrations)
    .innerJoin(channels, eq(channels.id, integrations.channelId))
    .where(
      and(
        eq(integrations.accountId, accountId),
        ROUTES_ITSELF.includes(kind)
          ? or(eq(integrations.channelId, channelId), eq(integrations.isActive, true))
          : eq(integrations.channelId, channelId),
      ),
    )
    .limit(1);

  return serving;
};

import { ORPCError } from '@orpc/server';
import { and, eq, sql } from 'drizzle-orm';
import { type Tx, withOrg } from '#/db/client.ts';
import { connectedAccount, currentConnection, integrationAccounts } from '#/db/integrations.ts';
import { publicKeys } from '#/db/public.ts';
import { logger } from '#/logger.ts';
import type { AccountRow } from '../../provider.ts';
import { openSecret } from '../../secrets.ts';
import { metaKey, stillConnected } from '../../store.ts';
import { holdMetaRoutes } from '../metaRelay.ts';
import { numberDetails, Secret, Settings, subscribe, type selectedPhone } from './graph.ts';

const businessKey = (id: string) => `whatsapp-waba:${id}`;
export const phoneKey = (id: string) => metaKey('whatsapp', id);

const ownerOf = async (tx: Tx, key: string) => {
  const [owner] = await tx.select().from(publicKeys).where(eq(publicKeys.key, key));

  return owner;
};

export const available = async (tx: Tx, orgId: string, wabaId: string) => {
  const owner = await ownerOf(tx, businessKey(wabaId));

  if (owner && owner.orgOf !== orgId)
    throw new ORPCError('CONFLICT', {
      message: 'This WhatsApp Business Account belongs to another workspace.',
    });

  return owner;
};

/** The two global keys serialize competing signups before any registration or subscription. */
export const claimNumber = async (
  tx: Tx,
  orgId: string,
  wabaId: string,
  phoneId: string,
  reconnectId?: string,
) => {
  const key = businessKey(wabaId);
  await holdMetaRoutes(tx, [key, phoneKey(phoneId)]);
  const owner = await available(tx, orgId, wabaId);
  const route = await ownerOf(tx, phoneKey(phoneId));

  if (route && (route.orgOf !== orgId || route.targetId !== reconnectId))
    throw new ORPCError('CONFLICT', { message: 'This WhatsApp number is already connected.' });

  if (reconnectId) {
    const [existing] = await tx
      .select()
      .from(integrationAccounts)
      .where(
        and(
          connectedAccount,
          eq(integrationAccounts.id, reconnectId),
          eq(integrationAccounts.provider, 'whatsapp'),
        ),
      )
      .for('update');

    if (!existing || existing.externalId !== phoneId || existing.config.wabaId !== wabaId)
      throw new ORPCError('BAD_REQUEST', {
        message: 'Reconnect the original WhatsApp number and business account.',
      });
  }

  if (!owner)
    await tx
      .insert(publicKeys)
      .values({ key, kind: 'whatsapp-waba', orgOf: orgId, targetId: wabaId });
};

export const restoreSubscription = (
  row: AccountRow,
  token: string,
  phone: Awaited<ReturnType<typeof selectedPhone>>,
) =>
  withOrg(row.orgId, async (tx) => {
    const business = Settings.parse(row.config);
    const { wabaId } = business;
    await holdMetaRoutes(tx, [businessKey(wabaId)]);

    if (!(await stillConnected(tx, row)) || !(await available(tx, row.orgId, wabaId)))
      throw new ORPCError('NOT_FOUND', { message: 'WhatsApp account disconnected.' });
    await subscribe(token, wabaId, 'POST');
    await tx
      .update(integrationAccounts)
      .set(numberDetails(business, phone))
      .where(currentConnection(row));
  });

/** Disconnect revokes local access even when Meta has already invalidated the grant. */
export const disconnectNumber = async (tx: Tx, row: AccountRow) => {
  const { wabaId } = Settings.parse(row.config);
  const key = businessKey(wabaId);
  await holdMetaRoutes(tx, [key]);
  const owner = await ownerOf(tx, key);

  if (owner?.orgOf !== row.orgId) return;

  const [another] = await tx
    .select({ id: integrationAccounts.id })
    .from(integrationAccounts)
    .where(
      and(
        connectedAccount,
        eq(integrationAccounts.provider, 'whatsapp'),
        sql`${integrationAccounts.config}->>'wabaId' = ${wabaId}`,
      ),
    )
    .limit(1);

  if (another) return;

  // The account row no longer has a token when a removal is retried after a restart.
  if (row.secret) {
    const { token } = openSecret(row.orgId, row.secret, Secret);
    await subscribe(token, wabaId, 'DELETE').catch((error: unknown) => {
      logger.warn(
        { err: error, accountId: row.id },
        'WhatsApp unsubscribe failed after local disconnect',
      );
    });
  }

  await tx.delete(publicKeys).where(eq(publicKeys.key, key));
};

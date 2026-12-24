import { and, eq, or } from 'drizzle-orm';
import { withOrg } from '#/db/client.ts';
import { whatsappIdentities as identities } from '#/db/whatsapp.ts';
import type { AccountRow } from '../../provider.ts';
import { activeIntegrationOf, stillConnected } from '../../store.ts';
import { holdMetaRoutes } from '../metaRelay.ts';

/**
 * Keep the first address as the thread key, even when Meta reveals or withholds the
 * phone later. Only a signed event carrying both addresses can associate them.
 * Ordinary phone contacts need no second record.
 */
export const senderKey = async (
  row: AccountRow,
  phone: string | undefined,
  businessUserId: string | undefined,
) => {
  if (!phone && !businessUserId) return;

  return withOrg(row.orgId, async (tx) => {
    const keys = [phone, businessUserId].flatMap((address) =>
      address ? [`whatsapp-sender:${row.id}:${address}`] : [],
    );

    await holdMetaRoutes(tx, keys);

    const matches = await tx
      .select()
      .from(identities)
      .where(
        and(
          eq(identities.accountId, row.id),
          or(
            phone ? eq(identities.phone, phone) : undefined,
            businessUserId ? eq(identities.businessUserId, businessUserId) : undefined,
          ),
        ),
      );

    const known = matches.find((item) => item.phone === phone) ?? matches[0];

    // A conflicting pair must never reassign another person's phone or thread.
    if (
      known &&
      ((phone && known.phone && phone !== known.phone) ||
        (businessUserId && businessUserId !== known.businessUserId))
    )
      return phone;

    if (known && (known.phone || !phone))
      return known.userFirst ? known.businessUserId : known.phone;

    if (!known && !businessUserId) return phone;

    if (!(await stillConnected(tx, row)) || !(await activeIntegrationOf(tx, row))) return;

    if (known) {
      await tx.update(identities).set({ phone }).where(eq(identities.id, known.id));

      return known.businessUserId;
    }

    if (businessUserId)
      await tx.insert(identities).values({
        orgId: row.orgId,
        accountId: row.id,
        businessUserId,
        phone,
        userFirst: !phone,
      });

    return phone ?? businessUserId;
  });
};

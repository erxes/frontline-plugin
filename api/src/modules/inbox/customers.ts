import { ORPCError } from '@orpc/server';
import { and, eq, sql } from 'drizzle-orm';
import { core } from '#/core.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { customerLinks } from '#/db/inbox.ts';
import { logger } from '#/logger.ts';
import type { Person } from '../integrations/provider.ts';

/**
 * The provider's user, as an adapter knows them; `email` when the provider gives one. `whoIs`
 * asks the provider for their name, once, when they become a customer.
 */
type Sender = {
  source: string;
  externalId: string;
  firstName: string;
  email?: string;
  phone?: string;
  whoIs?: () => Promise<Person | null>;
};

/** The sender's name at the provider; a refusal keeps the name the message gave and is logged. */
const nameOf = async (sender: Sender) => {
  const found = await sender.whoIs?.().catch((error: unknown) => {
    logger.warn(
      { err: error, source: sender.source, externalId: sender.externalId },
      'provider did not name a new customer',
    );

    return null;
  });

  return found ?? { firstName: sender.firstName };
};

/** The customer the sender is linked to, if any. */
const linkOf = async (tx: Tx, { source, externalId }: Sender) => {
  const [link] = await tx
    .select({ customerId: customerLinks.customerId })
    .from(customerLinks)
    .where(and(eq(customerLinks.source, source), eq(customerLinks.externalId, externalId)));

  return link?.customerId;
};

export const linkCustomer = async (
  tx: Tx,
  orgId: string,
  { source, externalId }: Pick<Sender, 'source' | 'externalId'>,
  customerId: string,
) => {
  const [link] = await tx
    .insert(customerLinks)
    .values({ orgId, source, externalId, customerId })
    .onConflictDoUpdate({
      target: [customerLinks.orgId, customerLinks.source, customerLinks.externalId],
      set: { customerId: sql`${customerLinks.customerId}` },
    })
    .returning({ customerId: customerLinks.customerId });

  if (!link) throw new ORPCError('INTERNAL_SERVER_ERROR');

  return link.customerId;
};

/**
 * The core customer behind a provider's user id: the linked one, else core's customer with that
 * email, else a new lead in core, and its link. Calls core outside any transaction. Two first
 * messages at once both ask core and the first link stays; the other removes the lead it made, so
 * no customer is left in core without a link.
 */
export const customerFor = async (orgId: string, sender: Sender) => {
  const linked = await withOrg(orgId, (tx) => linkOf(tx, sender));

  if (linked) return linked;

  const lead = { ...(await nameOf(sender)), state: 'lead' as const, source: sender.source };
  const customers = core.forOrg(orgId).customers;

  const { customer, created } =
    sender.email || sender.phone
      ? await customers.findOrCreate({
          ...lead,
          primaryEmail: sender.email,
          primaryPhone: sender.phone,
        })
      : { customer: await customers.create(lead), created: true };

  // Returns the link that stays: this one, or the one another first message made meanwhile.
  const customerId = await withOrg(orgId, (tx) => linkCustomer(tx, orgId, sender, customer.id));

  if (created && customerId !== customer.id)
    await customers.remove({ ids: [customer.id] }).catch((error: unknown) => {
      logger.error({ err: error, orgId, customerId: customer.id }, 'unlinked lead stays in core');
    });

  return customerId;
};

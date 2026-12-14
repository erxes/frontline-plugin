import type { PortalRequest } from '@erxes/plugin-sdk';
import { ORPCError, os } from '@orpc/server';
import { currentCustomer } from '../contacts/merges.ts';

/** A customer signed in to a portal: the one core keeps, if it merged theirs into another. */
export type Customer = { orgId: string; portalId: string; customerId: string };

/** The customer `call` is from, or null for a visitor who hasn't signed in. */
export const customerOf = async ({
  orgId,
  portalId,
  customer,
}: PortalRequest): Promise<Customer | null> =>
  customer && { orgId, portalId, customerId: await currentCustomer(orgId, customer.customerId) };

export const NOT_SIGNED_IN = 'Sign in first';

/** A portal's procedure, for anyone with its app: `routes.ts` has checked `context.call`. */
export const atPortal = os.$context<{ call: PortalRequest }>();

/** A procedure of the customer signed in to the portal, `context.customer`. */
export const asCustomer = atPortal.use(async ({ context: { call }, next }) => {
  const customer = await customerOf(call);

  if (!customer) throw new ORPCError('UNAUTHORIZED', { message: NOT_SIGNED_IN });

  return next({ context: { customer } });
});

/** Whom a customer's file receipts are for: them, on that portal. */
export const receiptOwner = ({ portalId, customerId }: Customer) =>
  `portal ${portalId} ${customerId}`;

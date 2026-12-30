import { ORPCError } from '@orpc/server';
import { and, eq } from 'drizzle-orm';
import { core } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { customerLinks } from '#/db/inbox.ts';

/** Callers by number: the same number on any line is the same customer. */
const PHONE_SOURCE = 'phone';

/** Compare local numbers without punctuation, leading zeros or Mongolia's country code. */
export const phoneKey = (phone: string) =>
  phone
    .replaceAll(/\D/g, '')
    .replace(/^0+/, '')
    .replace(/^976(?=\d{8}$)/, '') || phone;

const linkedCustomer = (orgId: string, phone: string) =>
  withOrg(orgId, async (tx) => {
    const [link] = await tx
      .select({ customerId: customerLinks.customerId })
      .from(customerLinks)
      .where(and(eq(customerLinks.source, PHONE_SOURCE), eq(customerLinks.externalId, phone)));

    return link?.customerId;
  });

/** Whether core still has the customer: one it deleted, or never had, is a NOT_FOUND. */
const coreHas = (orgId: string, customerId: string) =>
  core
    .forOrg(orgId)
    .customers.get({ id: customerId })
    .then(
      () => true,
      (error: unknown) => {
        if (error instanceof ORPCError && error.code === 'NOT_FOUND') return false;

        throw error;
      },
    );

/** Drops the number's link to a customer core no longer has, so the number links anew. */
const unlink = (orgId: string, phone: string, customerId: string) =>
  withOrg(orgId, (tx) =>
    tx
      .delete(customerLinks)
      .where(
        and(
          eq(customerLinks.source, PHONE_SOURCE),
          eq(customerLinks.externalId, phone),
          eq(customerLinks.customerId, customerId),
        ),
      ),
  );

/**
 * The core customer with this phone number: the linked one while core still has it, else core's
 * customer with that primary phone or a new lead, then its link. A link to a customer core
 * deleted would put every call from the number on a customer the inbox can't show.
 */
const customerByPhone = async (orgId: string, phone: string) => {
  const linked = await linkedCustomer(orgId, phone);

  if (linked && (await coreHas(orgId, linked))) return linked;

  if (linked) await unlink(orgId, phone, linked);

  const { customer } = await core.forOrg(orgId).customers.findOrCreate({
    primaryPhone: phone,
    firstName: phone,
    state: 'lead',
    source: 'call',
  });

  await withOrg(orgId, (tx) =>
    tx
      .insert(customerLinks)
      .values({ orgId, source: PHONE_SOURCE, externalId: phone, customerId: customer.id })
      .onConflictDoNothing(),
  );

  return (await linkedCustomer(orgId, phone)) ?? customer.id;
};

/** Core's customers with this number, as their primary phone or among their others. */
const customersWithPhone = async (orgId: string, phone: string) => {
  const key = phoneKey(phone);
  const { data } = await core.forOrg(orgId).customers.list({ search: key, limit: 50 });

  return data
    .filter((customer) =>
      [customer.primaryPhone, ...customer.phones].some((had) => had && phoneKey(had) === key),
    )
    .map((customer) => customer.id);
};

/**
 * Who a call is with: the number's customer, and when core has several customers with the number,
 * all of them, so a member confirms or switches which one, as the old CallPro inbox did. Calls core
 * outside any transaction.
 */
export const callerOf = async (orgId: string, phone: string) => {
  const customerId = await customerByPhone(orgId, phone);
  const others = (await customersWithPhone(orgId, phone)).filter((id) => id !== customerId);

  return { customerId, sharedCustomerIds: others.length ? [customerId, ...others] : [] };
};

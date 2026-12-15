import type { PluginJobDelivery } from '@erxes/core-contract';
import { enqueueJob } from '@erxes/plugin-sdk';
import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { core, JOBS, refusedByCore } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { customerLinks } from '#/db/inbox.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { logger } from '#/logger.ts';
import { downloadFile, FileRefused, storeFile } from '../files.ts';
import { AccountRefused, type AccountRow, type InboundMessage, inOrder } from './provider.ts';
import { ProviderRefused } from './providerApi.ts';
import { providerOf } from './providers/index.ts';

/**
 * A later message can recover a missing profile after a refusal or a reconnect. Claim each
 * author at most once a day across deliveries, including simultaneous ones.
 */
export const askProfiles = async (
  row: AccountRow,
  externalIds: string[],
  authors: Map<string, InboundMessage['author']>,
) => {
  await withOrg(row.orgId, async (tx) => {
    const asked = await tx
      .update(customerLinks)
      .set({ pictureAskedAt: sql`now()` })
      .where(
        and(
          eq(customerLinks.source, row.provider),
          inArray(customerLinks.externalId, externalIds),
          or(
            isNull(customerLinks.pictureAskedAt),
            lt(customerLinks.pictureAskedAt, sql`now() - interval '1 day'`),
          ),
        ),
      )
      .returning({ externalId: customerLinks.externalId });

    await inOrder(asked, ({ externalId }) =>
      enqueueJob(tx, {
        orgId: row.orgId,
        name: JOBS.customerPicture.name,
        payload: { accountId: row.id, externalId, name: authors.get(externalId)?.name },
      }),
    );
  });
};

/**
 * A refusal a later try won't change: a token the provider no longer takes, or any 4xx but a
 * timeout or too many requests.
 */
const refusedForGood = (error: unknown) =>
  error instanceof AccountRefused ||
  error instanceof FileRefused ||
  (error instanceof ProviderRefused &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 429) ||
  refusedByCore(error);

const Payload = z.object({
  accountId: z.string(),
  externalId: z.string(),
  name: z.string().optional(),
});

/** The account and the core customer the person is linked to now, or null for either gone. */
const linkedOf = (orgId: string, { accountId, externalId }: z.infer<typeof Payload>) =>
  withOrg(orgId, async (tx) => {
    const [account] = await tx
      .select()
      .from(integrationAccounts)
      .where(and(connectedAccount, eq(integrationAccounts.id, accountId)));

    if (!account) return null;

    const [link] = await tx
      .select({ customerId: customerLinks.customerId })
      .from(customerLinks)
      .where(
        and(eq(customerLinks.source, account.provider), eq(customerLinks.externalId, externalId)),
      );

    return link ? { account, customerId: link.customerId } : null;
  });

/** The picture at `url`, stored in core's storage as the organisation's file. */
const storePicture = async (orgId: string, url: string, from: string) => {
  const blob = await downloadFile(url, from);
  const contentType = blob.type || 'image/jpeg';

  return storeFile(orgId, {
    name: `profile.${contentType.split('/')[1] ?? 'jpg'}`,
    contentType,
    bytes: await blob.bytes(),
  });
};

/** No real part of the name is replaced, even if a link followed a merge. */
const unnamed = (
  person: { firstName: string | null; middleName: string | null; lastName: string | null },
  id: string,
) =>
  (!person.firstName?.trim() || person.firstName.trim() === id) &&
  !person.middleName?.trim() &&
  !person.lastName?.trim();

/** A private profile or expired photo needn't stop the other field from reaching core. */
export const copyProfile = async (job: PluginJobDelivery) => {
  const payload = Payload.parse(job.payload);
  const linked = await linkedOf(job.orgId, payload);

  if (!linked) return;

  const { account, customerId } = linked;
  const { externalId, name } = payload;
  const customers = core.forOrg(job.orgId).customers;
  const get = () => customers.get({ id: customerId });

  const onRefusal = (error: unknown) => {
    if (!refusedForGood(error)) throw error;

    logger.warn({ err: error, accountId: account.id, customerId }, 'customer profile unavailable');

    return null;
  };

  const customer = await get().catch(onRefusal);

  if (!customer) return;

  const provider = providerOf(account.provider).open(account);

  if (unnamed(customer, externalId)) {
    const person =
      name?.trim() && name !== externalId
        ? { firstName: name }
        : await provider.whoIs(externalId).catch(onRefusal);

    if (person && person.firstName !== externalId && unnamed(await get(), externalId))
      await customers.update({ id: customerId, ...person }).catch(onRefusal);
  }

  if (customer.avatarUrl || !provider.pictureOf) return;

  const url = await provider.pictureOf(externalId).catch(onRefusal);

  if (!url) return;

  const picture = await storePicture(job.orgId, url, account.provider).catch(onRefusal);

  if (picture && !(await get()).avatarUrl)
    await customers.update({ id: customerId, avatarUrl: picture.url }).catch(onRefusal);
};

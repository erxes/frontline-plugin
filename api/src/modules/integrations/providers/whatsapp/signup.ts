import { ORPCError } from '@orpc/server';
import { and, eq, gt, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { config as server } from '#/config.ts';
import { whatsappSignups as signups } from '#/db/whatsapp.ts';
import { reads, writes, writesWithCore } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { reportSoon } from '../../catalog.ts';
import { openSecret, sealSecret } from '../../secrets.ts';
import { Account, Into, intoChannel, saveAccount } from '../../store.ts';
import {
  appSettings,
  exchange,
  graphVersion,
  inspect,
  MetaId,
  numberDetails,
  Phone,
  register,
  Secret,
  selectedPhone,
  setupError,
  subscribe,
  validateToken,
} from './graph.ts';
import { available, claimNumber, phoneKey } from './ownership.ts';
import type { PluginMember } from '@erxes/plugin-sdk';
import type { Tx } from '#/db/client.ts';

const manage = PERMISSIONS.integrationManage;

const config = reads(manage)
  .route({ summary: 'Get public WhatsApp Embedded Signup settings' })
  .input(z.object({}))
  .output(
    z.object({
      appId: z.string(),
      configId: z.string(),
      graphVersion: z.string(),
      signupOrigin: z.url({ protocol: /^https$/ }).optional(),
      signupWindow: z.boolean(),
    }),
  )
  .handler(() => {
    const { appId, configId } = appSettings();

    const signupOrigin =
      server.whatsapp.signupOrigin ??
      (server.coreUiOrigin.startsWith('https://') ? server.coreUiOrigin : undefined);

    const signupWindow = Boolean(
      server.whatsapp.signupOrigin && server.whatsapp.signupOpeners.length,
    );

    return { appId, configId, graphVersion, signupOrigin, signupWindow };
  });

const Pending = createSelectSchema(signups)
  .omit({ secret: true, orgId: true, userId: true })
  .extend({ phones: z.array(Phone) });

/** Seals the token for this member until they pick a number. */
const hold = async (
  tx: Tx,
  member: PluginMember,
  { token, phones, business }: Awaited<ReturnType<typeof inspect>>,
  phoneNumberId?: string,
) => {
  const choices = phones.filter((phone) => phone.status !== 'BANNED');

  if (!choices.length || (phoneNumberId && !choices.some((phone) => phone.id === phoneNumberId)))
    throw new ORPCError('BAD_REQUEST', {
      message: 'The selected business account has no matching available number.',
    });
  await available(tx, member.orgId, business.id);

  const [pending] = await tx
    .insert(signups)
    .values({
      orgId: member.orgId,
      userId: member.userId,
      wabaId: business.id,
      businessName: business.name,
      businessId: business.owner_business_info?.id ?? null,
      secret: sealSecret(member.orgId, { token }),
      expiresAt: sql`now() + interval '15 minutes'`,
    })
    .returning({
      id: signups.id,
      wabaId: signups.wabaId,
      businessId: signups.businessId,
      businessName: signups.businessName,
      expiresAt: signups.expiresAt,
    });

  if (!pending) throw new ORPCError('INTERNAL_SERVER_ERROR');

  return { ...pending, phones: choices };
};

const finish = writesWithCore(
  manage,
  z.object({
    code: z.string().trim().min(1).max(8192),
    wabaId: MetaId,
    phoneNumberId: MetaId.optional(),
  }),
  async (_member, input) => exchange(input.code, input.wabaId).catch(setupError),
)
  .route({ summary: 'Exchange the Embedded Signup code and list verified business phone numbers' })
  .output(Pending)
  .handler(({ input, context: { tx, member, fromCore } }) =>
    hold(tx, member, fromCore, input.phoneNumberId),
  );

const withToken = writesWithCore(
  manage,
  z.object({ token: z.string().trim().min(1).max(4096), wabaId: MetaId }),
  async (_member, input) => inspect(input.token, input.wabaId).catch(setupError),
)
  .route({ summary: 'List business phone numbers with a system user token of this app' })
  .output(Pending)
  .handler(({ context: { tx, member, fromCore } }) => hold(tx, member, fromCore));

const mine = (id: string, userId: string) => and(eq(signups.id, id), eq(signups.userId, userId));

const cancel = writes(manage)
  .route({ summary: 'Discard your unfinished WhatsApp signup and its token' })
  .input(z.object({ id: z.uuid() }))
  .output(z.object({ id: z.string() }))
  .handler(async ({ input, context: { tx, member } }) => {
    await tx.delete(signups).where(mine(input.id, member.userId));

    return input;
  });

const connect = writes(manage)
  .route({ summary: 'Connect or renew a WhatsApp number and optionally join a channel' })
  .input(
    z.object({
      id: z.uuid(),
      phoneNumberId: MetaId,
      reconnectId: z.string().min(1).optional(),
      pin: z
        .string()
        .regex(/^\d{6}$/)
        .optional(),
      ...Into,
    }),
  )
  .output(Account)
  .handler(async ({ input, context: { tx, member, afterCommit } }) => {
    const channelId = await intoChannel(tx, member, input.channelId);

    const [pending] = await tx
      .delete(signups)
      .where(and(mine(input.id, member.userId), gt(signups.expiresAt, sql`now()`)))
      .returning();

    if (!pending)
      throw new ORPCError('NOT_FOUND', {
        message: 'Start WhatsApp signup again. This session expired or was cancelled.',
      });
    const { wabaId, businessName, businessId } = pending;
    const { token } = openSecret(member.orgId, pending.secret, Secret);
    const phoneId = input.phoneNumberId;
    await available(tx, member.orgId, wabaId);
    await validateToken(token, wabaId).catch(setupError);
    const phone = await selectedPhone(token, wabaId, phoneId).catch(setupError);
    await claimNumber(tx, member.orgId, wabaId, phoneId, input.reconnectId);

    if (phone.status !== 'CONNECTED') await register(token, phoneId, input.pin).catch(setupError);

    const account = await saveAccount(
      tx,
      member,
      {
        provider: 'whatsapp',
        externalId: phoneId,
        webhookKey: phoneKey(phoneId),
        ...numberDetails({ wabaId, businessName, businessId }, phone),
        secret: { token },
      },
      channelId,
    );

    await subscribe(token, wabaId, 'POST').catch(setupError);
    afterCommit(() => reportSoon(member.orgId));

    return account;
  });

export const whatsappProcedures = { config, finish, withToken, connect, cancel };

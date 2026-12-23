import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, desc, eq, inArray, isNotNull, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { core } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { callOperators, calls } from '#/db/calls.ts';
import { conversations } from '#/db/inbox.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { reads, readsWithCore, writesWithCore } from '#/orpc.ts';
import { call, pbxOf } from '../integrations/providers/call/call.ts';
import { EXTENSION } from '../integrations/providers/call/lines.ts';
import { pbxAction, pbxFailed } from '../integrations/providers/call/pbx.ts';
import { openSecret } from '../integrations/secrets.ts';
import { tagIdsOf } from '../inbox/shared.ts';
import { callCountWith } from './calls.ts';
import { IceServer, turnIceServers } from './turn.ts';

/**
 * The softphone core mounts on every page (`floatingWidget`): the member's SIP lines, the
 * extensions they can transfer to, and the call they are on, for its notes.
 */

const SipSecret = z.object({ password: z.string() });

/** The caller's extensions on connected PBXes that match `where`, with the PBX's account. */
const operatorLines = (tx: Tx, member: PluginMember, where: SQL) =>
  tx
    .select({ operator: callOperators, account: integrationAccounts })
    .from(callOperators)
    .innerJoin(integrationAccounts, eq(integrationAccounts.id, callOperators.accountId))
    .where(
      and(
        connectedAccount,
        eq(callOperators.userId, member.userId),
        eq(integrationAccounts.provider, 'call'),
        where,
      ),
    )
    .orderBy(integrationAccounts.name);

const lineOf = async (tx: Tx, member: PluginMember, accountId: string) => {
  const [found] = await operatorLines(tx, member, eq(callOperators.accountId, accountId));

  if (!found) throw new ORPCError('NOT_FOUND', { message: 'You have no extension on this PBX' });

  return { extension: found.operator.extension, pbx: pbxOf(call.open(found.account).account) };
};

/** The caller's line on the PBX, read in a transaction that ends before the PBX is asked. */
const lineFor = (member: PluginMember, accountId: string) =>
  withOrg(member.orgId, (tx) => lineOf(tx, member, accountId));

/**
 * The lines the caller's softphone signs in to: each extension with a SIP password, on the PBX's
 * WebRTC socket (`wss://<host>/ws`, the UCM's HTTPS port).
 */
const lines = reads(PERMISSIONS.callView)
  .route({
    summary:
      'List your softphone lines: each PBX extension with its SIP password and WebSocket URL',
  })
  .input(z.object({}))
  .output(
    z.array(
      z.object({
        accountId: z.string(),
        name: z.string(),
        extension: z.string(),
        password: z.string(),
        webSocketUrl: z.string(),
      }),
    ),
  )
  .handler(async ({ context: { tx, member } }) => {
    const rows = await operatorLines(tx, member, isNotNull(callOperators.sipSecret));

    return rows.flatMap(({ operator, account }) => {
      // An extension saved before extensions were checked can be anything; it can't sign in.
      if (!operator.sipSecret || !EXTENSION.test(operator.extension)) return [];

      const { config } = call.open(account).account;

      return {
        accountId: account.id,
        name: account.name,
        extension: operator.extension,
        password: openSecret(member.orgId, operator.sipSecret, SipSecret).password,
        webSocketUrl: `wss://${config.host}/ws`,
      };
    });
  });

/**
 * The ICE servers the softphone dials and answers through: the install's Cloudflare TURN
 * credentials, which expire, so the softphone asks again well before they do. Apart from the
 * lines, whose refetch would sign the phone in again.
 */
const iceServers = readsWithCore(PERMISSIONS.callView, z.object({}), turnIceServers)
  .route({ summary: 'Get the TURN servers your softphone calls through; their credentials expire' })
  .output(z.array(IceServer))
  .handler(({ context: { fromCore } }) => fromCore);

const PbxAccounts = z.object({
  account: z
    .array(
      z.object({
        extension: z.coerce.string(),
        fullname: z.string().nullish(),
        status: z.string().nullish(),
      }),
    )
    .default([]),
});

/** The PBX's other extensions, the ones the caller can transfer a call to. */
const extensions = readsWithCore(
  PERMISSIONS.callView,
  z.object({ accountId: z.string() }),
  async (member, input) => {
    const line = await lineFor(member, input.accountId);

    const { account } = await pbxAction(line.pbx, 'listAccount', PbxAccounts, {
      item_num: '500',
      options: 'extension,fullname,status',
      page: '1',
      sidx: 'extension',
      sord: 'asc',
    }).catch(pbxFailed);

    return account
      .filter((row) => row.extension !== line.extension)
      .map((row) => ({
        extension: row.extension,
        name: row.fullname ?? '',
        status: row.status ?? '',
      }));
  },
)
  .route({
    summary: "List the PBX's other extensions you can transfer a call to, with their status",
  })
  .output(z.array(z.object({ extension: z.string(), name: z.string(), status: z.string() })))
  .handler(({ context: { fromCore } }) => fromCore);

const Bridged = z.object({
  channel: z
    .array(
      z.object({
        callerid1: z.coerce.string().nullish(),
        callerid2: z.coerce.string().nullish(),
        channel1: z.string().nullish(),
        channel2: z.string().nullish(),
      }),
    )
    .default([]),
});

/** Hands the caller's call on to another extension: the PBX moves the caller's side of it. */
const transfer = writesWithCore(
  PERMISSIONS.callView,
  z.object({ accountId: z.string(), extension: z.string().trim().min(1).max(30) }),
  async (member, input) => {
    const line = await lineFor(member, input.accountId);

    const bridged = await pbxAction(line.pbx, 'listBridgedChannels', Bridged).catch(pbxFailed);

    const channel = bridged.channel
      .map((row) =>
        row.callerid1 === line.extension
          ? row.channel1
          : row.callerid2 === line.extension
            ? row.channel2
            : null,
      )
      .find(Boolean);

    if (!channel) throw new ORPCError('NOT_FOUND', { message: 'You are on no call to transfer' });

    await pbxAction(line.pbx, 'callTransfer', z.unknown(), {
      extension: input.extension,
      channel,
    }).catch(pbxFailed);

    return { extension: input.extension };
  },
)
  .route({ summary: 'Transfer the call you are on to another extension of the same PBX' })
  .output(z.object({ extension: z.string() }))
  .handler(({ context: { fromCore } }) => fromCore);

/**
 * The caller's latest call that is ringing or on, by the member or their extension, with the
 * conversation its notes go to and that conversation's tags. Null until the PBX reports it.
 */
const current = reads(PERMISSIONS.callView)
  .route({
    summary:
      'Get your call ringing or on at a PBX, with its conversation; null until the PBX reports it',
  })
  .input(z.object({ accountId: z.string() }))
  .output(
    z
      .object({
        id: z.string(),
        conversationId: z.string(),
        customerId: z.string(),
        customerPhone: z.string(),
        tagIds: z.array(z.string()),
      })
      .nullable(),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    const { extension } = await lineOf(tx, member, input.accountId);

    const [found] = await tx
      .select({
        id: calls.id,
        conversationId: calls.conversationId,
        customerId: calls.customerId,
        customerPhone: calls.customerPhone,
        tagIds: tagIdsOf,
      })
      .from(calls)
      .innerJoin(conversations, eq(conversations.id, calls.conversationId))
      .where(
        and(
          eq(calls.accountId, input.accountId),
          inArray(calls.status, ['ringing', 'active']),
          or(eq(calls.answeredBy, member.userId), eq(calls.extension, extension)),
        ),
      )
      .orderBy(desc(calls.startedAt))
      .limit(1);

    return found ?? null;
  });

/**
 * Core's name for the customer, or null when it has none with a letter in it: a caller core
 * first hears of is named by their number. Null too for a customer core no longer has.
 */
const customerName = async (member: PluginMember, { customerId }: { customerId: string }) => {
  const customer = await core
    .forOrg(member.orgId)
    .customers.get({ id: customerId })
    .catch((error: unknown) => {
      if (error instanceof ORPCError && error.code === 'NOT_FOUND') return null;

      throw error;
    });

  const name = [customer?.firstName, customer?.lastName].filter(Boolean).join(' ').trim();

  return /\p{L}/u.test(name) ? name : null;
};

/**
 * Who is on a call, for a phone that shows only the number: their name, and how many calls with
 * them the member may know of, this one too. Only for a customer of a call the member sees.
 */
const caller = readsWithCore(
  PERMISSIONS.callView,
  z.object({ customerId: z.string() }),
  customerName,
)
  .route({
    summary:
      "Get the name of a customer you have a call with, null when it's only a number, and your calls with them",
  })
  .output(z.object({ name: z.string().nullable(), calls: z.number() }))
  .handler(async ({ input, context: { tx, member, fromCore } }) => {
    const callCount = await callCountWith(tx, member, input.customerId);

    if (callCount === 0)
      throw new ORPCError('NOT_FOUND', { message: 'No call of yours is with this customer' });

    return { name: fromCore, calls: callCount };
  });

export const phoneProcedures = { lines, iceServers, extensions, transfer, current, caller };

import { randomBytes, randomUUID } from 'node:crypto';
import { ORPCError } from '@orpc/server';
import { and, eq, getTableColumns, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import type { PluginMember } from '@erxes/plugin-sdk';
import { config } from '#/config.ts';
import { logger } from '#/logger.ts';
import { reportSoon } from '../../catalog.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { callOperators, callQueues } from '#/db/calls.ts';
import { currentConnection, integrationAccounts } from '#/db/integrations.ts';
import { isBlockedIp } from '#/modules/outbound.ts';
import { reads, writesWithCore } from '#/orpc.ts';
import {
  Account,
  accountColumns,
  accountRow,
  Into,
  intoChannel,
  saveAccount,
  webhookKeyOf,
} from '../../store.ts';
import { call, callApi } from './call.ts';
import { Lines, saveLines } from './lines.ts';
import { checkPbx } from './pbx.ts';
import { queueChannelsOf, saveQueueChannels } from './queueChannels.ts';
import { takesCalls } from './record.ts';
import { callWebhookUrl, followedQueues, routeCalls, sameRoute, unrouteCalls } from './relay.ts';

const Host = z
  .string()
  .trim()
  .regex(/^[a-z0-9.-]+(:\d{1,5})?$/i, 'A host name, with a port if not 443')
  .refine((host) => !isBlockedIp(host.replace(/:\d+$/, '')), 'A public address, not a private one');

const TimeZone = z.string().refine((zone) => Intl.supportedValuesOf('timeZone').includes(zone), {
  message: 'An IANA time zone, such as Asia/Ulaanbaatar',
});

export const Phone = z.string().trim().min(3).max(30);

/** A trunk's name on the PBX, as its CDRs and events name it. */
const Trunk = z.string().trim().max(100).default('');

const PbxInput = z.object({
  /** What the account is called in frontline; empty, its phone number. */
  name: z.string().trim().max(100).default(''),
  phone: Phone,
  /** The trunk calls come in through and the one they go out on, which tell a call's direction. */
  srcTrunk: Trunk,
  dstTrunk: Trunk,
  timeZone: TimeZone,
});

export const newKey = () => randomBytes(24).toString('base64url');

/** pbx-relay refusing a route refuses the change, in the relay's words. */
const relayRefused = (error: unknown) => {
  throw new ORPCError('BAD_REQUEST', {
    message: error instanceof Error ? error.message : 'pbx-relay failed',
    cause: error,
  });
};

const ConnectInput = PbxInput.extend({
  host: Host,
  queues: Lines.queues.default([]),
  operators: Lines.operators.optional(),
  ...Into,
});

/** What connect sets up with the PBX and pbx-relay before it saves the account. */
type Routed = { id: string; existing: boolean; webhookSecret: string; webhookKey: string };

/** The same phone on one host can have several routes. Match the relay's normalized trunks and queues. */
const routeOf = async (tx: Tx, input: z.infer<typeof ConnectInput>) => {
  const routes = await tx
    .select({
      id: integrationAccounts.id,
      config: integrationAccounts.config,
      status: integrationAccounts.status,
      queues: sql<
        string[]
      >`coalesce(array_agg(${callQueues.queue}) filter (where ${callQueues.queue} is not null), '{}')`,
    })
    .from(integrationAccounts)
    .leftJoin(callQueues, eq(callQueues.accountId, integrationAccounts.id))
    .where(
      and(
        eq(integrationAccounts.provider, 'call'),
        sql`lower(${integrationAccounts.config}->>'host') = ${input.host.toLowerCase()} and ${integrationAccounts.config}->>'phone' = ${input.phone}`,
      ),
    )
    .groupBy(integrationAccounts.id);

  const queues = input.queues.map((line) => line.queue);

  const matches = routes.filter((row) =>
    sameRoute(
      [PbxInput.pick({ srcTrunk: true, dstTrunk: true }).parse(row.config), row.queues],
      [input, queues],
    ),
  );

  if (matches.length > 1)
    throw new ORPCError('CONFLICT', { message: 'More than one account matches this PBX route' });

  return matches[0];
};

/** Saves a connected PBX as an account in its channel, with its queues and operators. */
const saveConnected = async (
  tx: Tx,
  member: PluginMember,
  input: z.infer<typeof ConnectInput>,
  routed: Routed,
) => {
  const { channelId, name, queues, operators, ...settings } = input;

  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`frontline-pbx:${member.orgId}:${input.host.toLowerCase()}:${input.phone}`}, 0))`,
  );
  const existing = await routeOf(tx, input);

  if (existing && existing.id !== routed.id)
    throw new ORPCError('CONFLICT', { message: 'This PBX route was connected concurrently' });

  const account = await saveAccount(
    tx,
    member,
    {
      id: routed.id,
      provider: 'call',
      // The account's own id: a PBX's accounts are told apart by their trunks and queues.
      externalId: routed.id,
      name: name || input.phone,
      config: settings,
      secret: { webhookSecret: routed.webhookSecret },
      webhookKey: routed.webhookKey,
    },
    await intoChannel(tx, member, channelId),
  );

  await saveLines(tx, member.orgId, account.id, { queues, operators });

  if (!existing || queues.some((line) => line.channelId))
    await saveQueueChannels(tx, member, account, queues);

  return account;
};

/**
 * Connects a Grandstream UCM: frontline signs in to it as the install's API user
 * (`CALL_API_USER`), then hands out the address and secret its events are signed with, and with
 * pbx-relay routes its trunks and queues here, all before the transaction opens, so a refusal
 * saves nothing. Its queues and operators can come with it, as the old form took them.
 * A retry or reconnect keeps the account for the same number, trunks and queues on this PBX.
 * pbx-relay refuses a trunk or queue another account already routes.
 */
const connect = writesWithCore(
  PERMISSIONS.integrationManage,
  ConnectInput,
  async (member, input): Promise<Routed> => {
    const refused = await checkPbx({
      orgId: member.orgId,
      host: input.host,
      ...callApi(),
    });

    if (refused) throw new ORPCError('BAD_REQUEST', { message: refused });

    const existing = await withOrg(member.orgId, async (tx) => {
      await intoChannel(tx, member, input.channelId);

      const route = await routeOf(tx, input);

      if (!route || route.status === 'disconnected') return route;
      const row = await accountRow(tx, route.id);

      return {
        ...route,
        credentials: {
          webhookKey: await webhookKeyOf(tx, row),
          webhookSecret: call.open(row).account.secret.webhookSecret,
        },
      };
    });

    const credentials = existing && 'credentials' in existing ? existing.credentials : undefined;

    const pbx = {
      id: existing?.id ?? randomUUID(),
      existing: Boolean(existing && existing.status !== 'disconnected'),
      host: input.host,
      srcTrunk: input.srcTrunk,
      dstTrunk: input.dstTrunk,
      webhookSecret: credentials?.webhookSecret ?? randomBytes(32).toString('hex'),
      webhookKey: credentials?.webhookKey ?? newKey(),
    };

    await routeCalls(
      pbx,
      input.queues.map(({ queue }) => queue),
      pbx.webhookKey,
    ).catch(relayRefused);

    return pbx;
  },
)
  .route({
    summary: 'Connect a Grandstream UCM phone system, routing its trunks and queues here',
  })
  .output(Account)
  .handler(({ input, context: { tx, member, fromCore, afterCommit } }) => {
    afterCommit(() => reportSoon(member.orgId));

    // The route is already up: an account that isn't saved takes it down again, or its trunks and
    // queues would stay held for an account that doesn't exist.
    return saveConnected(tx, member, input, fromCore).catch(async (error: unknown) => {
      if (!fromCore.existing)
        await unrouteCalls(fromCore.id).catch((cause: unknown) =>
          logger.error({ err: cause, accountId: fromCore.id }, 'pbx-relay kept an unsaved route'),
        );
      throw error;
    });
  });

const Queue = createSelectSchema(callQueues).omit({ orgId: true, live: true }).extend({
  /** The channel the queue's calls go to; null, the account's own channel. */
  channelId: z.string().nullable(),
});

const Operator = createSelectSchema(callOperators)
  .omit({ orgId: true, sipSecret: true })
  .extend({ hasSipPassword: z.boolean() });

const { orgId: _queueOrg, live: _live, ...queueColumns } = getTableColumns(callQueues);

const {
  orgId: _operatorOrg,
  sipSecret: _sipSecret,
  ...operatorColumns
} = getTableColumns(callOperators);

const phoneAccount = async (tx: Tx, id: string) => {
  const row = await accountRow(tx, id);

  if (row.provider !== 'call' && row.provider !== 'callpro')
    throw new ORPCError('NOT_FOUND', { message: 'No such phone account' });

  return row;
};

/**
 * A phone account's settings: its queues, its operators, and where its posts go. A PBX's events
 * are signed with `webhookSecret`, by pbx-relay when the install has one (`relayed`), else by a
 * bridge run by hand; a CallPro address is its own secret.
 */
const settings = reads(PERMISSIONS.integrationManage)
  .route({
    summary:
      "Get a phone account's settings: queues, operators, webhook address and secret, and whether calls reach a channel",
  })
  .input(z.object({ accountId: z.string() }))
  .output(
    z.object({
      account: Account,
      queues: z.array(Queue),
      operators: z.array(Operator),
      webhookUrl: z.string().nullable(),
      webhookSecret: z.string().nullable(),
      /** Whether an active integration takes its calls; without one they are dropped. */
      inChannel: z.boolean(),
      /** Whether pbx-relay routes the PBX's events here, so no bridge needs its address. */
      relayed: z.boolean(),
    }),
  )
  .handler(async ({ input, context: { tx } }) => {
    const row = await phoneAccount(tx, input.accountId);
    const { secret: _secret, orgId: _orgId, ...account } = row;
    const key = await webhookKeyOf(tx, row);
    const channelOf = await queueChannelsOf(tx, row.id);

    return {
      account,
      queues: (
        await tx
          .select(queueColumns)
          .from(callQueues)
          .where(eq(callQueues.accountId, row.id))
          .orderBy(callQueues.queue)
      ).map((queue) => ({ ...queue, channelId: channelOf.get(queue.queue) ?? null })),
      operators: await tx
        .select({
          ...operatorColumns,
          hasSipPassword: sql<boolean>`${callOperators.sipSecret} is not null`,
        })
        .from(callOperators)
        .where(eq(callOperators.accountId, row.id))
        .orderBy(callOperators.extension),
      webhookUrl: key && callWebhookUrl(row.provider, key),
      webhookSecret: row.provider === 'call' ? call.open(row).account.secret.webhookSecret : null,
      inChannel: await takesCalls(tx, row),
      relayed: row.provider === 'call' && config.pbxRelay !== null,
    };
  });

/** A PBX account, refusing a CallPro line, which has no settings past its number. */
const pbxAccount = async (tx: Tx, id: string) => {
  const row = await phoneAccount(tx, id);

  if (row.provider !== 'call')
    throw new ORPCError('BAD_REQUEST', { message: 'A CallPro line has no queues or operators' });

  return row;
};

/**
 * Saves a PBX's settings and name, the queues frontline follows and the members who answer it by
 * extension, as `saveLines` keeps them. A change of its trunks or queues routes them through
 * pbx-relay first, before the transaction opens, so a refusal saves nothing.
 */
const saveSettings = writesWithCore(
  PERMISSIONS.integrationManage,
  PbxInput.extend({
    accountId: z.string(),
    ...Lines,
  }),
  async (member, input) => {
    if (!config.pbxRelay) return;

    const { row, queues, key } = await withOrg(member.orgId, async (tx) => {
      const pbx = await pbxAccount(tx, input.accountId);

      return {
        row: pbx,
        queues: await followedQueues(tx, pbx.id),
        key: await webhookKeyOf(tx, pbx),
      };
    });

    const { config: stored, secret } = call.open(row).account;
    const wanted = input.queues.map(({ queue }) => queue);

    if (sameRoute([stored, queues], [input, wanted])) return;

    const pbx = {
      id: row.id,
      host: stored.host,
      srcTrunk: input.srcTrunk,
      dstTrunk: input.dstTrunk,
      webhookSecret: secret.webhookSecret,
    };

    await routeCalls(pbx, wanted, key).catch(relayRefused);
  },
)
  .route({
    summary:
      "Save a phone system's settings, name, followed queues with each queue's channel, and operators by extension",
  })
  .output(Account)
  .handler(async ({ input, context: { tx, member } }) => {
    const { accountId, queues, operators, name, ...changes } = input;
    const row = await pbxAccount(tx, accountId);

    const { config: stored } = call.open(row).account;

    const [saved] = await tx
      .update(integrationAccounts)
      .set({
        config: { ...stored, ...changes },
        name: name || changes.phone,
      })
      .where(currentConnection(row))
      .returning(accountColumns);

    if (!saved) throw new ORPCError('NOT_FOUND');

    await saveLines(tx, member.orgId, accountId, { queues, operators });
    await saveQueueChannels(tx, member, saved, queues);

    return saved;
  });

export const callProcedures = { connect, settings, saveSettings };

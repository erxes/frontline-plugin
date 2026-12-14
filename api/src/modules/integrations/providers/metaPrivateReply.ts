import { ORPCError } from '@orpc/server';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { META_PROVIDERS, metaPrivateReplies, type MetaProvider } from '#/db/meta.ts';
import { logger } from '#/logger.ts';
import { takeOver } from '../../inbox/assign.ts';
import { handToPerson } from '../../inbox/operator.ts';
import { customerFor, linkCustomer } from '../../inbox/customers.ts';
import { receiveIn } from '../../inbox/receive.ts';
import { signalConversations, signalMembers } from '../../inbox/shared.ts';
import { markRefused } from '../accounts.ts';
import { AccountRefused, type AccountRow } from '../provider.ts';
import { ProviderRefused } from '../providerApi.ts';
import { activeIntegrationOf } from '../store.ts';
import { forgetConnection } from './metaConnection.ts';
import { graph, metaAccount, TOKEN_REFUSED } from './metaGraph.ts';
import {
  type Code,
  codeOf,
  notSent,
  type PrivateReplyResult as Result,
} from './metaPrivateReplyResult.ts';
import { providerOf } from './index.ts';

interface PrivateReply {
  orgId: string;
  accountId: string;
  commentId: string;
  message: string;
  idempotencyKey: string;
  actorUserId: string | null;
}

interface Delivered {
  metaMessageId: string | null;
  recipientId: string | null;
}

type Claim =
  | { status: 'claimed' }
  | ({ status: 'delivered' } & Delivered)
  | { status: 'blocked'; result: Result };

const blocked = (code: Code, known?: Partial<Result>): Claim => ({
  status: 'blocked',
  result: notSent(code, known),
});

const tooLong = (provider: MetaProvider, message: string) =>
  provider === 'instagram' ? Buffer.byteLength(message) > 1000 : message.length > 2000;

const LinkedPage = z.object({ pageId: z.string() });

const pageOf = (row: AccountRow) =>
  row.provider === 'instagram'
    ? (LinkedPage.safeParse(row.config).data?.pageId ?? 'me')
    : row.externalId;

const commentOf = async (tx: Tx, accountId: string, commentId: string) => {
  const rows = await tx
    .select({
      id: conversations.id,
      operator: conversations.operator,
      accountId: integrations.accountId,
      customerId: conversations.customerId,
      expired: sql<boolean>`${messages.createdAt} < now() - interval '7 days'`,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
    .where(
      and(
        eq(messages.externalId, commentId),
        isNotNull(messages.customerId),
        inArray(integrations.kind, META_PROVIDERS),
      ),
    );

  return rows.find((row) => row.accountId === accountId) ?? rows[0];
};

const RETRYABLE: ReadonlySet<Code> = new Set([
  'rate_limited',
  'token_expired',
  'missing_permission',
]);

const heldAt = (provider: MetaProvider, commentId: string) =>
  and(eq(metaPrivateReplies.provider, provider), eq(metaPrivateReplies.commentId, commentId));

const claim = async (
  tx: Tx,
  provider: MetaProvider,
  { orgId, accountId, commentId, idempotencyKey }: PrivateReply,
): Promise<Claim> => {
  const [claimed] = await tx
    .insert(metaPrivateReplies)
    .values({ orgId, provider, commentId, accountId, idempotencyKey, status: 'sending' })
    .onConflictDoNothing()
    .returning({ commentId: metaPrivateReplies.commentId });

  if (claimed) return { status: 'claimed' };

  const [held] = await tx.select().from(metaPrivateReplies).where(heldAt(provider, commentId));

  if (!held) throw new ORPCError('INTERNAL_SERVER_ERROR');

  const { metaMessageId, recipientId, metaCode, error } = held;

  if (held.status === 'sent')
    return held.idempotencyKey === idempotencyKey
      ? { status: 'delivered', metaMessageId, recipientId }
      : blocked('already_sent', { metaMessageId, recipientId });

  if (held.status !== 'refused') return blocked('uncertain', { error });

  const code = codeOf(metaCode);

  if (!RETRYABLE.has(code)) return blocked(code, { metaCode, error });

  const [again] = await tx
    .update(metaPrivateReplies)
    .set({ status: 'sending', accountId, idempotencyKey, updatedAt: sql`now()` })
    .where(and(heldAt(provider, commentId), eq(metaPrivateReplies.status, 'refused')))
    .returning({ commentId: metaPrivateReplies.commentId });

  return again ? { status: 'claimed' } : blocked('uncertain');
};

const prepare = (reply: PrivateReply) =>
  withOrg(reply.orgId, async (tx) => {
    const { row, provider, token } = await metaAccount(tx, reply.accountId);
    const comment = await commentOf(tx, row.id, reply.commentId);

    const account = {
      row,
      provider,
      token,
      integrationId: await activeIntegrationOf(tx, row),
      customerId: comment?.customerId ?? null,
      thread: comment?.accountId === row.id ? comment : null,
    };

    const refused =
      comment?.accountId && comment.accountId !== row.id
        ? blocked('wrong_account')
        : comment?.expired
          ? blocked('window_expired')
          : tooLong(provider, reply.message)
            ? blocked('message_too_long')
            : null;

    return { ...account, claimed: refused ?? (await claim(tx, provider, reply)) };
  });

type Prepared = Awaited<ReturnType<typeof prepare>>;

const Sent = z.object({
  message_id: z.string().trim().min(1),
  recipient_id: z.string().optional(),
});

type Outcome = Pick<
  typeof metaPrivateReplies.$inferSelect,
  'status' | 'metaMessageId' | 'recipientId' | 'metaCode' | 'metaSubcode' | 'error'
>;

const UNSENT = {
  metaMessageId: null,
  recipientId: null,
  metaCode: null,
  metaSubcode: null,
  error: null,
};

const failed = (error: unknown): Outcome => {
  const why = error instanceof Error ? error.message : 'Meta did not answer';

  if (error instanceof AccountRefused)
    return { ...UNSENT, status: 'refused', metaCode: TOKEN_REFUSED, error: why };

  if (error instanceof ProviderRefused && error.status >= 400 && error.status < 500)
    return {
      ...UNSENT,
      status: 'refused',
      metaCode: error.code ?? null,
      metaSubcode: error.subcode ?? null,
      error: why,
    };

  return { ...UNSENT, status: 'unknown', error: why };
};

const send = async ({ row, token }: Prepared, { commentId, message }: PrivateReply) => {
  const answer = Sent.safeParse(
    await graph(`${pageOf(row)}/messages`, token, {
      method: 'POST',
      body: { recipient: { comment_id: commentId }, message: { text: message } },
    }),
  );

  if (!answer.success) throw new Error('Meta gave the message no id');

  return {
    ...UNSENT,
    status: 'sent' as const,
    metaMessageId: answer.data.message_id,
    recipientId: answer.data.recipient_id ?? null,
  };
};

const settle = (
  provider: MetaProvider,
  { orgId, commentId }: PrivateReply,
  { status, metaMessageId, recipientId, metaCode, metaSubcode, error }: Outcome,
) =>
  withOrg(orgId, (tx) =>
    tx
      .update(metaPrivateReplies)
      .set({
        status,
        metaMessageId,
        recipientId,
        metaCode,
        metaSubcode,
        error,
        updatedAt: sql`now()`,
      })
      .where(heldAt(provider, commentId)),
  );

const keepInInbox = async (
  { row, provider, integrationId, customerId }: Prepared,
  { orgId, message, actorUserId }: PrivateReply,
  { metaMessageId, recipientId }: Delivered,
) => {
  if (!integrationId || !metaMessageId || !recipientId) return null;

  const sender = { source: provider, externalId: recipientId, firstName: recipientId };

  const commenter =
    customerId ??
    (await customerFor(orgId, {
      ...sender,
      whoIs: () => providerOf(provider).open(row).whoIs(recipientId),
    }));

  return withOrg(orgId, async (tx) => {
    const received = await receiveIn(tx, orgId, {
      integrationId,
      customerId: await linkCustomer(tx, orgId, sender, commenter),
      externalConversationId: recipientId,
      externalId: metaMessageId,
      content: message,
      fromTeam: true,
      sentBy: actorUserId ?? undefined,
    });

    if (received.changed) {
      await takeOver(tx, [received.changed.id]);
      await signalConversations(tx, orgId, [received.changed]);
    }

    return { conversationId: received.message.conversationId, messageId: received.message.id };
  });
};

const delivered = async (
  prepared: Prepared,
  reply: PrivateReply,
  { metaMessageId, recipientId }: Delivered,
  alreadySent: boolean,
): Promise<Result> => {
  const { orgId, accountId, commentId } = reply;

  const kept = await keepInInbox(prepared, reply, { metaMessageId, recipientId }).catch(
    (error: unknown) => {
      logger.error(
        { err: error, orgId, accountId, commentId, metaMessageId },
        'private reply sent, not kept in the inbox',
      );

      return null;
    },
  );

  return {
    sent: true,
    alreadySent,
    code: null,
    metaCode: null,
    error: null,
    metaMessageId,
    recipientId,
    conversationId: kept?.conversationId ?? null,
    messageId: kept?.messageId ?? null,
  };
};

const attempt = async (prepared: Prepared, reply: PrivateReply): Promise<Result> => {
  const { row, provider } = prepared;
  const { orgId, accountId, commentId, idempotencyKey, actorUserId } = reply;

  const outcome = await send(prepared, reply).catch(failed);

  await settle(provider, reply, outcome);

  const { status, metaCode, metaSubcode, metaMessageId, error } = outcome;

  logger.info(
    {
      orgId,
      accountId,
      provider,
      commentId,
      outcome: status,
      metaCode,
      metaSubcode,
      metaMessageId,
      idempotencyKey,
      actorUserId,
    },
    'private reply',
  );

  if (status === 'sent') return delivered(prepared, reply, outcome, false);

  if (metaCode === TOKEN_REFUSED) {
    forgetConnection(row.connectionId);
    await markRefused(row, new AccountRefused(error ?? 'Meta no longer takes the token'));
  }

  return status === 'refused'
    ? notSent(codeOf(metaCode), { metaCode, error })
    : notSent('uncertain', { error });
};

export const sendPrivateReply = async (reply: PrivateReply): Promise<Result> => {
  const prepared = await prepare(reply);
  const { claimed, thread } = prepared;

  const result =
    claimed.status === 'blocked'
      ? claimed.result
      : claimed.status === 'delivered'
        ? await delivered(prepared, reply, claimed, true)
        : await attempt(prepared, reply);

  if (thread)
    await withOrg(reply.orgId, async (tx) => {
      if (!result.sent && !result.metaMessageId) await handToPerson(tx, reply.orgId, [thread]);
      await signalMembers(tx, reply.orgId, [thread.id]);
    });

  return result;
};

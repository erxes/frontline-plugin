import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '#/db/client.ts';
import { conversations, integrations } from '#/db/inbox.ts';
import { metaPrivateReplies as replies, PRIVATE_REPLY_STATUSES } from '#/db/meta.ts';
import { AccountRefused } from '../provider.ts';
import { ProviderRefused } from '../providerApi.ts';
import { TOKEN_REFUSED } from './metaGraph.ts';

export type Outcome = Pick<
  typeof replies.$inferSelect,
  'status' | 'metaMessageId' | 'recipientId' | 'metaCode' | 'metaSubcode' | 'error'
>;

export const UNSENT = {
  metaMessageId: null,
  recipientId: null,
  metaCode: null,
  metaSubcode: null,
  error: null,
};

export const failed = (error: unknown): Outcome => {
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

const PRIVATE_REPLY_CODES = [
  'wrong_account',
  'window_expired',
  'message_too_long',
  'already_sent',
  'uncertain',
  'token_expired',
  'missing_permission',
  'reply_not_allowed',
  'unsupported_recipient',
  'rate_limited',
  'meta_refused',
] as const;

export type Code = (typeof PRIVATE_REPLY_CODES)[number];

const CODE_OF = new Map<number, Code>([
  [TOKEN_REFUSED, 'token_expired'],
  [10, 'missing_permission'],
  [200, 'missing_permission'],
  [230, 'missing_permission'],
  [10900, 'already_sent'],
  [10903, 'reply_not_allowed'],
  [551, 'unsupported_recipient'],
  [2018001, 'unsupported_recipient'],
  [4, 'rate_limited'],
  [17, 'rate_limited'],
  [32, 'rate_limited'],
  [613, 'rate_limited'],
]);

export const codeOf = (metaCode: number | null): Code =>
  (metaCode === null ? undefined : CODE_OF.get(metaCode)) ?? 'meta_refused';

export const PrivateDelivery = {
  privateStatus: z.enum(PRIVATE_REPLY_STATUSES).nullable(),
  privateRefusal: z.enum(PRIVATE_REPLY_CODES).nullable(),
  privateConversationId: z.string().nullable(),
};

/** Only the same integration's private thread can be opened from a comment. */
export const privateDeliveries = (tx: Tx, integrationId: string) =>
  tx
    .select({
      commentId: replies.commentId,
      status: replies.status,
      refusal: sql<
        number | null
      >`case when ${replies.status} = 'refused' then coalesce(${replies.metaCode}, 0) end`
        .mapWith(codeOf)
        .as('refusal'),
      conversationId: conversations.id,
    })
    .from(replies)
    .innerJoin(
      integrations,
      and(
        eq(integrations.id, integrationId),
        eq(integrations.accountId, replies.accountId),
        eq(integrations.kind, replies.provider),
      ),
    )
    .leftJoin(
      conversations,
      and(
        eq(conversations.integrationId, integrationId),
        eq(conversations.externalId, replies.recipientId),
      ),
    )
    .as('private_deliveries');

export const PrivateReplyResult = z.object({
  sent: z.boolean(),
  alreadySent: z.boolean(),
  code: z.enum(PRIVATE_REPLY_CODES).nullable(),
  metaCode: z.number().nullable(),
  error: z.string().nullable(),
  metaMessageId: z.string().nullable(),
  recipientId: z.string().nullable(),
  conversationId: z.string().nullable(),
  messageId: z.string().nullable(),
});

export type PrivateReplyResult = z.infer<typeof PrivateReplyResult>;

export const notSent = (
  code: Code,
  known: Partial<PrivateReplyResult> = {},
): PrivateReplyResult => ({
  metaCode: null,
  error: null,
  metaMessageId: null,
  recipientId: null,
  conversationId: null,
  messageId: null,
  ...known,
  sent: false,
  alreadySent: false,
  code,
});

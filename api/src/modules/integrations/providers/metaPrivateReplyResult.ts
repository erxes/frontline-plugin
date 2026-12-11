import { z } from 'zod';
import { TOKEN_REFUSED } from './metaGraph.ts';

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

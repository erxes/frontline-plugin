import { randomUUID } from 'node:crypto';
import type { MetaProvider } from '#/db/meta.ts';
import {
  conversationWith,
  fakeProviders,
  fixture,
  graphApi,
  type ProviderCall,
  runQueued,
  type serve,
  signedByMeta,
} from './fakes.ts';

const PROVIDER_COMMENTS = {
  facebook: {
    fixture: 'meta-feed.json',
    commentId: 'post-9_c1',
    thread: 'comment:page-1_post-9:asid-7',
    recipientId: 'psid-7',
  },
  instagram: {
    fixture: 'instagram-comments.json',
    commentId: 'ig-c1',
    thread: 'comment:media-3:igsid-5',
    recipientId: 'igsid-5',
  },
};

const isPrivateReply = ({ method, body }: ProviderCall) =>
  method === 'POST' && JSON.stringify(body ?? null).includes('"comment_id"');

export const privateReplies = (calls: ProviderCall[]) => calls.filter(isPrivateReply);

export const metaRefusal = (code: number, subcode?: number, message = `Meta says ${code}`) =>
  Response.json({ error: { message, code, error_subcode: subcode } }, { status: 400 });

const withPrivateReplies =
  (answer: (call: ProviderCall) => unknown) =>
  (call: ProviderCall): unknown =>
    isPrivateReply(call)
      ? answer(call)
      : call.method === 'POST' && call.url.pathname.endsWith('/comments')
        ? { id: `answer-${randomUUID()}` }
        : graphApi(call);

export const NOT_SENT = {
  sent: false,
  alreadySent: false,
  metaMessageId: null,
  recipientId: null,
  conversationId: null,
  messageId: null,
};

export const commentsThrough =
  ({ connectMeta, deliver }: Pick<ReturnType<typeof serve>, 'connectMeta' | 'deliver'>) =>
  async (
    orgId: string,
    provider: MetaProvider = 'facebook',
    answer: () => unknown = () => ({
      recipient_id: PROVIDER_COMMENTS[provider].recipientId,
      message_id: 'm_private',
    }),
  ) => {
    const calls = fakeProviders(withPrivateReplies(answer));
    const { owner, account, integration } = await connectMeta(orgId, provider);
    const { commentId, recipientId, thread, ...comments } = PROVIDER_COMMENTS[provider];
    const raw = fixture(comments.fixture);

    await deliver('/meta', raw, signedByMeta(raw));
    await runQueued();

    const conversationId = await conversationWith(orgId, thread);

    return {
      calls,
      owner,
      account,
      integration,
      commentId,
      recipientId,
      conversationId,
      reply: (message = 'Here is your code', idempotencyKey?: string) =>
        owner.integrations.meta.privateReply({
          conversationId,
          commentId,
          message,
          idempotencyKey,
        }),
    };
  };

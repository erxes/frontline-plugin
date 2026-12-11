import type { CoreCall } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { META_ACTIONS } from '#/core.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations } from '#/db/inbox.ts';
import { META_PROVIDERS, type MetaProvider } from '#/db/meta.ts';
import { metaAccountIn } from './providers/metaGraph.ts';
import { postOf } from './providers/metaPosts.ts';
import { sendPrivateReply } from './providers/metaPrivateReply.ts';
import { postOfThread } from './providers/metaWebhook.ts';

const Given = z
  .string()
  .trim()
  .nullish()
  .transform((value) => value || undefined);

const Context = z.object({
  event: z
    .object({
      payload: z
        .object({
          conversationId: Given,
          integrationId: Given,
          commentId: Given,
          postId: Given,
        })
        .nullish(),
    })
    .nullish(),
});

const ReplyCall = z.object({
  input: z.object({ message: z.string().trim().min(1).max(10_000), commentId: Given }),
  context: Context,
});

const PostCall = z.object({ input: z.object({ postId: Given }), context: Context });

const PostId = z.string().regex(/^[\w-]+$/, 'No such post');

const NO_PAYLOAD = { conversationId: undefined, integrationId: undefined };

const unprocessable = (message: string) => new ORPCError('UNPROCESSABLE_CONTENT', { message });

const accountOf = async (tx: Tx, provider: MetaProvider, context: z.infer<typeof Context>) => {
  const { conversationId, integrationId } = context.event?.payload ?? NO_PAYLOAD;

  const [conversation] = conversationId
    ? await tx
        .select({
          integrationId: conversations.integrationId,
          externalId: conversations.externalId,
        })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
    : [];

  const through = conversation?.integrationId ?? integrationId;

  if (!through) throw unprocessable(`The run started on no ${provider} conversation`);

  const account = await metaAccountIn(tx, through);

  if (account.provider !== provider)
    throw unprocessable(`The run started on ${account.provider}, not ${provider}`);

  return { ...account, threadPostId: postOfThread(conversation?.externalId ?? null) };
};

type Step = (call: CoreCall, provider: MetaProvider, body: unknown, key: string) => Promise<object>;

const privateReply: Step = async (call, provider, body, key) => {
  const { input, context } = ReplyCall.parse(body);
  const commentId = input.commentId ?? context.event?.payload?.commentId;

  if (!commentId) throw unprocessable('The run started on no comment');

  const { row } = await withOrg(call.orgId, (tx) => accountOf(tx, provider, context));

  return sendPrivateReply({
    orgId: call.orgId,
    accountId: row.id,
    commentId,
    message: input.message,
    idempotencyKey: key,
    actorUserId: call.userId,
  });
};

const getPost: Step = async (call, provider, body) => {
  const { input, context } = PostCall.parse(body);
  const account = await withOrg(call.orgId, (tx) => accountOf(tx, provider, context));
  const postId = input.postId ?? context.event?.payload?.postId ?? account.threadPostId;

  if (!postId) throw unprocessable('The run started on no post');

  return postOf(account, PostId.parse(postId));
};

const STEPS = new Map(
  META_PROVIDERS.flatMap((provider) => [
    [META_ACTIONS[provider].privateReply.type, { provider, run: privateReply }] as const,
    [META_ACTIONS[provider].getPost.type, { provider, run: getPost }] as const,
  ]),
);

export const metaStepOf = (type: string) => {
  const step = new Map<string, { provider: MetaProvider; run: Step }>(STEPS).get(type);

  return (
    step &&
    ((call: CoreCall, body: unknown, key: string) => step.run(call, step.provider, body, key))
  );
};

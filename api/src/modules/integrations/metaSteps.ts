import { createHash, randomUUID } from 'node:crypto';
import type { CoreCall } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { META_ACTIONS } from '#/core.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { META_PROVIDERS, type MetaProvider } from '#/db/meta.ts';
import { DEFAULT_COMMENT } from '#/sendFields.ts';
import { postMessage, queueSend } from '../inbox/post.ts';
import { signalMembers } from '../inbox/shared.ts';
import { json } from './actions.ts';
import { askMeta, metaAccountIn } from './providers/metaGraph.ts';
import { postOf } from './providers/metaPosts.ts';
import { sendPrivateReply } from './providers/metaPrivateReply.ts';
import { facebookPage, FacebookPost, publishOnce } from './providers/metaPublish.ts';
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

const lines = (value: unknown) =>
  typeof value === 'string'
    ? value
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : value;

const PublishCall = z.object({
  input: z.object({
    accountId: Given,
    message: FacebookPost.shape.message,
    link: Given.pipe(FacebookPost.shape.link),
    imageUrl: Given.pipe(FacebookPost.shape.imageUrl),
    imageUrls: json(z.preprocess(lines, FacebookPost.shape.imageUrls)),
  }),
});

const CommentCall = z.object({
  input: z.object({
    phrase: Given,
    message: z.string().trim().min(1).max(10_000),
    acknowledgment: Given.pipe(z.string().max(10_000).optional()),
  }),
  context: z.object({
    event: z.object({
      payload: z.object({
        conversationId: z.string().min(1),
        commentId: z.string().min(1),
        messageId: z.string().min(1),
      }),
    }),
  }),
});

const PostId = z.string().regex(/^[\w-]+$/, 'No such post');

const NO_PAYLOAD = { conversationId: undefined, integrationId: undefined };

const unprocessable = (message: string) => new ORPCError('UNPROCESSABLE_CONTENT', { message });

const accountOf = async (tx: Tx, provider: MetaProvider, context: z.input<typeof Context>) => {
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

  const result = await sendPrivateReply({
    orgId: call.orgId,
    accountId: row.id,
    commentId,
    message: input.message,
    idempotencyKey: key,
    actorUserId: call.userId,
  });

  if (!result) throw unprocessable('No such comment');

  return result;
};

const words = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll(/[\p{P}\s]+/gu, ' ')
    .trim();

/** Match only the stored comment that triggered this step. No override or latest-comment lookup. */
const triggerOf = async (
  tx: Tx,
  accountId: string,
  {
    conversationId,
    commentId,
    messageId,
  }: z.infer<typeof CommentCall>['context']['event']['payload'],
) => {
  const [found] = await tx
    .select({
      id: conversations.id,
      customerId: conversations.customerId,
      integrationId: conversations.integrationId,
      externalId: conversations.externalId,
      content: messages.content,
      operator: conversations.operator,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
    .where(
      and(
        eq(integrations.accountId, accountId),
        eq(integrations.isActive, true),
        eq(messages.conversationId, conversationId),
        eq(messages.id, messageId),
        eq(messages.externalId, commentId),
        eq(messages.internal, false),
        isNotNull(messages.customerId),
      ),
    )
    .for('update', { of: conversations });

  if (!found || !postOfThread(found.externalId))
    throw unprocessable('No such comment on this thread');

  return found;
};

const commentToDm: Step = async (call, provider, body, key) => {
  const { input, context } = CommentCall.parse(body);
  const trigger = context.event.payload;
  const { row } = await withOrg(call.orgId, (tx) => accountOf(tx, provider, context));
  const phrase = words(input.phrase ?? DEFAULT_COMMENT);

  const matching = async (tx: Tx) => {
    const comment = await triggerOf(tx, row.id, trigger);

    return phrase && words(comment.content) === phrase && comment.operator !== 'person'
      ? comment
      : null;
  };

  const skipped = { matched: false, sent: false };

  if (!(await withOrg(call.orgId, matching))) return skipped;

  const delivery = createHash('sha256')
    .update(
      JSON.stringify([
        call.orgId,
        row.id,
        trigger.messageId,
        key,
        input.message,
        input.acknowledgment,
      ]),
    )
    .digest('base64url');

  const result = await sendPrivateReply(
    {
      orgId: call.orgId,
      accountId: row.id,
      commentId: trigger.commentId,
      message: input.message,
      idempotencyKey: `comment-to-dm:${delivery}`,
      actorUserId: call.userId,
    },
    async (tx) => Boolean(await matching(tx)),
  );

  if (!result) return skipped;
  const content = input.acknowledgment;

  if (result.sent && result.metaMessageId && content)
    await withOrg(call.orgId, async (tx) => {
      const comment = await matching(tx);

      if (!comment) return;

      const ack = await postMessage(tx, call, comment, {
        id: `ack:${delivery}`,
        content,
        internal: false,
        attachments: [],
        mentionedUserIds: [],
        replyToId: trigger.messageId,
        providerData: { acknowledgmentFor: trigger.commentId, accountId: row.id },
      });

      if (ack.deliveryStatus !== 'failed') return;

      // Only a definitive refusal can reopen this exact, unedited acknowledgment.
      const [retry] = await tx
        .update(messages)
        .set({ deliveryStatus: 'queued', queuedAt: sql`now()` })
        .where(
          and(
            eq(messages.id, ack.id),
            eq(messages.deliveryStatus, 'failed'),
            eq(messages.conversationId, trigger.conversationId),
            eq(messages.replyToId, trigger.messageId),
            eq(messages.content, content),
            isNull(messages.editedAt),
            isNull(messages.externalId),
            sql`${messages.providerData} @> '{"ackRefused":true}'::jsonb`,
          ),
        )
        .returning({ id: messages.id });

      if (retry) {
        await queueSend(tx, call.orgId, retry.id, `${retry.id}:${randomUUID()}`);
        await signalMembers(tx, call.orgId, [comment.id]);
      }
    });

  return { matched: true, ...result };
};

const getPost: Step = async (call, provider, body) => {
  const { input, context } = PostCall.parse(body);
  const account = await withOrg(call.orgId, (tx) => accountOf(tx, provider, context));
  const postId = input.postId ?? context.event?.payload?.postId ?? account.threadPostId;

  if (!postId) throw unprocessable('The run started on no post');

  return postOf(account, PostId.parse(postId));
};

/** The organisation's one connected Facebook page, for a step that names none. */
const onlyPage = async (tx: Tx) => {
  const [page, another] = await tx
    .select({ id: integrationAccounts.id })
    .from(integrationAccounts)
    .where(and(connectedAccount, eq(integrationAccounts.provider, 'facebook')))
    .limit(2);

  if (!page) throw unprocessable('No Facebook page is connected');

  if (another)
    throw unprocessable('Several Facebook pages are connected: give the step an account ID');

  return page.id;
};

const publishPost: Step = async (call, _provider, body, key) => {
  const { accountId, ...post } = PublishCall.parse(body).input;

  const page = await withOrg(call.orgId, async (tx) =>
    facebookPage(tx, accountId ?? (await onlyPage(tx))),
  );

  return askMeta(publishOnce(page, post, key));
};

const STEPS = new Map<string, { provider: MetaProvider; run: Step }>([
  [META_ACTIONS.facebook.publishPost.type, { provider: 'facebook', run: publishPost }],
  ...META_PROVIDERS.flatMap((provider) => [
    [META_ACTIONS[provider].commentToDm.type, { provider, run: commentToDm }] as const,
    [META_ACTIONS[provider].privateReply.type, { provider, run: privateReply }] as const,
    [META_ACTIONS[provider].getPost.type, { provider, run: getPost }] as const,
  ]),
]);

export const metaStepOf = (type: string) => {
  const step = STEPS.get(type);

  return (
    step &&
    ((call: CoreCall, body: unknown, key: string) => step.run(call, step.provider, body, key))
  );
};

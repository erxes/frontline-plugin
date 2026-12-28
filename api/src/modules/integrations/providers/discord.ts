import { enqueueJob } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { MessageReferenceType, RouteBases, Routes } from 'discord-api-types/v10';
import { z } from 'zod';
import { JOBS } from '#/core.ts';
import { reportSoon } from '../catalog.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { writesWithCore } from '#/orpc.ts';
import { attachedFile } from '#/modules/files.ts';
import {
  AccountRefused,
  defineProvider,
  type OutboundMessage,
  sendInParts,
  SendRejected,
} from '../provider.ts';
import { providerApi } from '../providerApi.ts';
import { botText } from './botText.ts';
import { Account, Into, intoChannel, saveAccount } from '../store.ts';

const Secret = z.object({ token: z.string() });

const User = z.object({ id: z.string(), username: z.string() });

const Application = z.object({ id: z.string() });

const Sent = z.object({ id: z.string(), channel_id: z.string() });

const Failure = z.object({ message: z.string() });

const restApi = providerApi({
  name: 'Discord',
  prefix: RouteBases.api,
  readError: (body, status) => ({
    why: Failure.safeParse(body).data?.message,
    deadToken: status === 401,
  }),
});

/**
 * One Discord REST call as the bot. Resolves to the parsed body, null for 204 No Content, or
 * fails with Discord's message.
 */
export const rest = (
  token: string,
  route: `/${string}`,
  { method = 'GET', body }: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown } = {},
) =>
  restApi(route, {
    method,
    headers: { authorization: `Bot ${token}` },
    ...(body instanceof FormData ? { body } : body ? { json: body } : {}),
  }).json();

const why = (error: unknown) => (error instanceof Error ? error.message : 'Discord failed');

const botOf = async (token: string) => User.parse(await rest(token, Routes.user('@me')));

/** A message to forward as Discord does, with the member's note (`inbox/forwards.ts`). */
const Forwarded = z.object({
  forward: z.object({ threadId: z.string(), messageId: z.string(), note: z.string() }),
});

/**
 * Forwards the message, then sends the note as a message of its own, as Discord's app does: a
 * forward carries no text. The reply is known by the forward's id.
 */
const sendForward = async (
  token: string,
  { threadId, parts }: OutboundMessage,
  { note, ...from }: z.infer<typeof Forwarded>['forward'],
) => {
  const bodies = [
    {
      message_reference: {
        type: MessageReferenceType.Forward,
        channel_id: from.threadId,
        message_id: from.messageId,
      },
    },
    ...(note ? [{ content: note }] : []),
  ];

  const [first] = await sendInParts(
    parts,
    bodies,
    async (body) =>
      Sent.parse(await rest(token, Routes.channelMessages(threadId), { method: 'POST', body })).id,
  );

  if (!first) throw new SendRejected('Discord forwarded nothing');

  return first;
};

/** A Discord bot: a conversation is one channel or thread it was added to. */
export const discord = defineProvider({
  name: 'discord',
  Config: z.object({}),
  Secret,
  check: async ({ secret }) => botOf(secret.token).then(() => null, why),
  // The text and every file go as one message. Discord refuses more than it takes, and then the
  // reply fails rather than goes without them. A quoted message that is gone sends the reply on
  // its own.
  send: async ({ row, secret }, message) => {
    const { forward } = Forwarded.safeParse(message.providerData).data ?? {};

    if (forward) return sendForward(secret.token, message, forward);

    const files = await Promise.all(
      message.attachments.map((file) => attachedFile(row.orgId, file)),
    );

    const body = new FormData();

    body.set(
      'payload_json',
      JSON.stringify({
        // Discord shows markdown, so a bot's answer goes as written.
        content: botText(message, { markdown: true }),
        attachments: files.map((file, id) => ({ id, filename: file.name })),
        ...(message.quotedId && {
          message_reference: { message_id: message.quotedId, fail_if_not_exists: false },
        }),
      }),
    );
    files.forEach((file, id) => body.set(`files[${id}]`, file));

    const sent = Sent.parse(
      await rest(secret.token, Routes.channelMessages(message.threadId), { method: 'POST', body }),
    );

    return sent.id;
  },
  // Discord keeps several emoji on a message: the bot has one while any member does.
  react: async ({ secret }, { threadId, message, emoji, emojis }) => {
    await rest(
      secret.token,
      Routes.channelMessageOwnReaction(threadId, message.externalId, encodeURIComponent(emoji)),
      { method: emojis.includes(emoji) ? 'PUT' : 'DELETE' },
    );
  },
  typing: {
    everyMs: 8000,
    show: ({ secret }, threadId) =>
      rest(secret.token, Routes.channelTyping(threadId), { method: 'POST' }),
  },
});

/**
 * Connects a bot by its token from Discord's developer portal, once Discord accepts it, with its
 * application's id, which the link that adds the bot to a server names. Discord is asked before
 * the transaction opens.
 */
const connect = writesWithCore(
  PERMISSIONS.integrationManage,
  z.object({ token: z.string().trim().min(20).max(200), ...Into }),
  (_member, input) =>
    Promise.all([
      botOf(input.token),
      rest(input.token, Routes.currentApplication()).then((answer) => Application.parse(answer)),
    ]).catch((error: unknown) => {
      throw new ORPCError('BAD_REQUEST', {
        message:
          error instanceof AccountRefused ? `Discord refused the token: ${why(error)}` : why(error),
      });
    }),
)
  .route({ summary: "Connect a Discord bot by its token from Discord's developer portal" })
  .output(Account)
  .handler(
    async ({
      input,
      context: {
        tx,
        member,
        afterCommit,
        fromCore: [bot, application],
      },
    }) => {
      afterCommit(() => reportSoon(member.orgId));

      const account = await saveAccount(
        tx,
        member,
        {
          provider: 'discord',
          externalId: bot.id,
          name: bot.username,
          config: { applicationId: application.id },
          secret: { token: input.token },
        },
        await intoChannel(tx, member, input.channelId),
      );

      // Its gateway opens now rather than on the next minute's run.
      await enqueueJob(tx, { orgId: member.orgId, name: JOBS.discordGateway.name, payload: {} });

      return account;
    },
  );

export const discordProcedures = { connect };

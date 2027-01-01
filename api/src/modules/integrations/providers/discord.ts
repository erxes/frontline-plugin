import { enqueueJob } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { RouteBases, Routes } from 'discord-api-types/v10';
import { z } from 'zod';
import { JOBS } from '#/core.ts';
import { reportSoon } from '../catalog.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { writesWithCore } from '#/orpc.ts';
import { attachedFile } from '#/modules/files.ts';
import { AccountRefused, defineProvider, inOrder, sendInParts, SendRejected } from '../provider.ts';
import { providerApi, ProviderRefused } from '../providerApi.ts';
import { botText } from './botText.ts';
import { splitText } from './splitText.ts';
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
  {
    method = 'GET',
    body,
  }: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown } = {},
) =>
  restApi(route, {
    method,
    headers: { authorization: `Bot ${token}` },
    ...(body instanceof FormData ? { body } : body ? { json: body } : {}),
  }).json();

const why = (error: unknown) => (error instanceof Error ? error.message : 'Discord failed');

const botOf = async (token: string) => User.parse(await rest(token, Routes.user('@me')));

/** The characters one message of a reply holds: Discord refuses over 2,000. */
const PART_CHARS = 1900;

/** The most messages one reply goes out as, so an answer can't flood a channel. */
const MAX_PARTS = 10;

/** A reply's text as the messages it goes out as. */
const textParts = (text: string) => {
  const parts = splitText(text, PART_CHARS);

  if (parts.length > MAX_PARTS)
    throw new SendRejected(
      `The text takes ${parts.length} Discord messages, and a reply goes out as ${MAX_PARTS} at most`,
    );

  return parts;
};

/** Deletes one of the bot's messages; one already gone is what was asked for. */
const removeMessage = (token: string, threadId: string, id: string) =>
  rest(token, Routes.channelMessage(threadId, id), { method: 'DELETE' }).catch((error: unknown) => {
    if (!(error instanceof ProviderRefused && error.status === 404)) throw error;
  });

/** A Discord bot: a conversation is one channel or thread it was added to. */
export const discord = defineProvider({
  name: 'discord',
  Config: z.object({}),
  Secret,
  check: async ({ secret }) => botOf(secret.token).then(() => null, why),
  // A long text goes as several messages: the first quotes the message the member answers, the last
  // carries every file. Discord refuses more files than it takes, and then the reply fails rather
  // than goes without them. A quoted message that is gone sends the reply on its own.
  send: async ({ row, secret }, message) => {
    const files = await Promise.all(
      message.attachments.map((file) => attachedFile(row.orgId, file)),
    );

    // Discord shows markdown, so a bot's answer goes as written.
    const texts = textParts(botText(message, { markdown: true }));
    const parts = (texts.length ? texts : ['']).map((content, index) => ({ content, index }));

    const [first] = await sendInParts(message.parts, parts, async ({ content, index }) => {
      const carried = index === parts.length - 1 ? files : [];
      const body = new FormData();

      body.set(
        'payload_json',
        JSON.stringify({
          content,
          attachments: carried.map((file, id) => ({ id, filename: file.name })),
          ...(index === 0 &&
            message.quotedId && {
              message_reference: { message_id: message.quotedId, fail_if_not_exists: false },
            }),
        }),
      );
      carried.forEach((file, id) => body.set(`files[${id}]`, file));

      const sent = Sent.parse(
        await rest(secret.token, Routes.channelMessages(message.threadId), {
          method: 'POST',
          body,
        }),
      );

      return sent.id;
    });

    if (!first) throw new SendRejected('A reply needs text or a file');

    return first;
  },
  // The new text goes into the messages the reply went out as, and those it no longer fills are
  // deleted. The first always stays, since the inbox knows the reply by its id, and the last does
  // when it carries the files. A longer text can't grow in place: a new message would land under
  // what came since.
  edit: async ({ secret }, { threadId, sent, text, hasFiles }) => {
    const texts = textParts(text);

    if (texts.length > sent.length)
      throw new SendRejected(
        `The new text takes ${texts.length} Discord messages, and the reply went out as ${sent.length}. Shorten it, or send a new reply`,
      );

    const kept = sent.filter(
      (_, index) => index < texts.length || (hasFiles && index === sent.length - 1),
    );

    await inOrder(
      kept.map((id, index) => ({ id, content: texts[index] ?? '' })),
      ({ id, content }) =>
        rest(secret.token, Routes.channelMessage(threadId, id), {
          method: 'PATCH',
          body: { content },
        }),
    );
    await inOrder(
      sent.filter((id) => !kept.includes(id)),
      (id) => removeMessage(secret.token, threadId, id),
    );

    return kept;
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

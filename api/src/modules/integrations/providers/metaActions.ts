import { ORPCError } from '@orpc/server';
import type { z } from 'zod';
import { AccountRefused, type OpenAccount, type OutboundReaction } from '../provider.ts';
import { forgetConnection } from './metaConnection.ts';
import { graph, type Secret } from './metaGraph.ts';
import { postOfThread } from './metaWebhook.ts';

export type MetaAccount = OpenAccount<unknown, z.infer<typeof Secret>>;

/**
 * `call` through the account's page token. When Meta refuses the token, the app of the core
 * connection the page came through is read again on its next use.
 */
export const watched = <T>({ row }: MetaAccount, call: Promise<T>) =>
  call.catch((error: unknown) => {
    if (error instanceof AccountRefused) forgetConnection(row.connectionId);

    throw error;
  });

/** The only reaction Messenger and Instagram take from a page. */
const LOVE = '❤';

/**
 * Puts the page's ❤️ on the customer's message, or takes it back when no member has it. A
 * comment takes no reactions this way.
 */
export const reactThrough = async (account: MetaAccount, reaction: OutboundReaction) => {
  const { secret } = account;
  const loved = reaction.emojis.some((emoji) => emoji.replaceAll('️', '') === LOVE);

  if (postOfThread(reaction.threadId) || reaction.emoji.replaceAll('️', '') !== LOVE)
    throw new ORPCError('BAD_REQUEST', { message: 'Meta takes only ❤️ on a message' });

  // Not through askMeta: the inbox names the provider in its refusal, and the adapter needs a
  // refused token as it is to mark the page broken.
  await watched(
    account,
    graph('me/messages', secret.pageToken, {
      method: 'POST',
      body: {
        recipient: { id: reaction.to },
        sender_action: loved ? 'react' : 'unreact',
        payload: loved
          ? { message_id: reaction.message.externalId, reaction: 'love' }
          : { message_id: reaction.message.externalId },
      },
    }),
  );
};

/** The three dots, which Meta drops after 20 seconds or once the answer arrives. */
export const typing = {
  everyMs: 15_000,
  show: (account: MetaAccount, threadId: string) =>
    watched(
      account,
      graph('me/messages', account.secret.pageToken, {
        method: 'POST',
        body: { recipient: { id: threadId }, sender_action: 'typing_on' },
      }),
    ),
};

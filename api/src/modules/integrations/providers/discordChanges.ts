import {
  type APIPartialEmoji,
  GatewayDispatchEvents,
  type GatewayDispatchPayload,
  type GatewayMessageUpdateDispatchData,
  Routes,
} from 'discord-api-types/v10';
import { deliverChange } from '../changes.ts';
import { deliverInbound, deliverReactions } from '../inbound.ts';
import type { AccountRow } from '../provider.ts';
import { discord, rest } from './discord.ts';
import { DiscordMessage, inboundOf, pollBlocks } from './discordInbound.ts';

/** The work each channel's latest event waits on, by bot and channel. */
const turns = new Map<string, Promise<void>>();

/**
 * Runs `step` once the channel's earlier events are done, so an edit or a reaction never overtakes
 * the message it is about while that message's files are still being kept. An earlier event's
 * failure is its own.
 */
const inTurn = async (row: AccountRow, channelId: string, step: () => Promise<void>) => {
  const channel = `${row.id}:${channelId}`;
  const turn = (turns.get(channel) ?? Promise.resolve()).then(step, step);

  turns.set(channel, turn);

  try {
    await turn;
  } finally {
    if (turns.get(channel) === turn) turns.delete(channel);
  }
};

/**
 * Changes a message its customer edited, or whose poll closed. Discord sends the same event when
 * it unfolds a link or pins the message, and only an edit carries `edited_timestamp`.
 */
const keepUpdate = async (row: AccountRow, updated: GatewayMessageUpdateDispatchData) => {
  const { edited_timestamp: editedAt } = updated;
  const message = inboundOf(row.externalId, updated);

  if (!message || (!editedAt && !updated.poll)) return;

  await deliverChange(row, message, async () => ({
    blocks: message.blocks,
    edited: editedAt
      ? { text: message.text, files: message.files ?? [], at: new Date(editedAt) }
      : undefined,
  }));
};

type About = { channel_id: string; message_id: string };

/** Reads a poll again after a vote, which names only its voter and answer, for its counts. */
const keepVote = (row: AccountRow, { channel_id: threadId, message_id: messageId }: About) =>
  deliverChange(row, { threadId, messageId }, async () => {
    const { token } = discord.open(row).account.secret;

    const message = DiscordMessage.parse(
      await rest(token, Routes.channelMessage(threadId, messageId)),
    );

    return { blocks: pollBlocks(message.poll) };
  });

/** An emoji as the inbox shows it: itself, or a server's own one by its name. */
const emojiOf = ({ id, name }: APIPartialEmoji) => (id ? `:${name ?? 'emoji'}:` : (name ?? ''));

/**
 * Puts one emoji on the message or takes it off, for the person who did, or for everyone when a
 * moderator took it, or every emoji, off.
 */
const keepReaction = (
  row: AccountRow,
  event: About & { user_id?: string; emoji?: APIPartialEmoji },
  added: boolean,
) => {
  const emoji = event.emoji && emojiOf(event.emoji);

  return deliverReactions(row, [
    {
      threadId: event.channel_id,
      messageId: event.message_id,
      author: event.user_id ? { externalId: event.user_id } : null,
      emojis: added && emoji ? [emoji] : [],
      only: emoji,
    },
  ]);
};

/** Brings an event about a message to the inbox, each channel's in the order they came. */
export const keepEvent = async (row: AccountRow, { t: type, d: event }: GatewayDispatchPayload) => {
  if (type === GatewayDispatchEvents.MessageCreate) {
    const message = inboundOf(row.externalId, event);

    if (message) await inTurn(row, event.channel_id, () => deliverInbound(row, [message]));
  }

  if (type === GatewayDispatchEvents.MessageUpdate)
    await inTurn(row, event.channel_id, () => keepUpdate(row, event));

  if (
    type === GatewayDispatchEvents.MessagePollVoteAdd ||
    type === GatewayDispatchEvents.MessagePollVoteRemove
  )
    await inTurn(row, event.channel_id, () => keepVote(row, event));

  if (type === GatewayDispatchEvents.MessageReactionAdd)
    await inTurn(row, event.channel_id, () => keepReaction(row, event, true));

  if (
    type === GatewayDispatchEvents.MessageReactionRemove ||
    type === GatewayDispatchEvents.MessageReactionRemoveAll ||
    type === GatewayDispatchEvents.MessageReactionRemoveEmoji
  )
    await inTurn(row, event.channel_id, () => keepReaction(row, event, false));
};

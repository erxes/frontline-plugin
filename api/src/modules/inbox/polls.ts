import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { MessageBlock } from '#/db/blocks.ts';

/** How long voting may last, in hours: from one to a week. */
const POLL_HOURS = [1, 4, 8, 24, 72, 168] as const;

/** The most characters a poll's question and each of its answers take at Discord. */
const QUESTION = 300;
const ANSWER = 55;

/** A poll a member sends: its question is the message's text. */
export const NewPoll = z.object({
  answers: z.array(z.string().trim().min(1).max(ANSWER)).min(2).max(10),
  multiple: z.boolean().default(false),
  hours: z.literal(POLL_HOURS).default(24),
});

/** The poll as its message keeps it, with no votes yet; the provider numbers answers from 1. */
export const pollBlock = (
  { answers, multiple, hours }: z.output<typeof NewPoll>,
  {
    content,
    attachments,
    internal,
  }: { content: string; attachments: unknown[]; internal: boolean },
): MessageBlock => {
  if (internal || !content || content.length > QUESTION || attachments.length)
    throw new ORPCError('BAD_REQUEST', {
      message: `Write the poll's question as a reply under ${QUESTION} characters, without files`,
    });

  return {
    kind: 'poll',
    answers: answers.map((text, index) => ({ id: index + 1, text, emoji: null, votes: 0 })),
    multiple,
    endsAt: new Date(Date.now() + hours * 60 * 60 * 1000).toISOString(),
    closed: false,
  };
};

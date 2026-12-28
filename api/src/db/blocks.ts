import { AgentBlock } from '@erxes/core-contract';
import { z } from 'zod';

const WebUrl = z.url({ protocol: /^https?$/ }).max(2000);

const Title = z.string().trim().min(1).max(200);

/**
 * What tapping a button does: sends `payload` back as the customer's reply, which an automation
 * listening for it answers; opens `url`; or calls `phone`.
 */
export const ReplyButton = z.discriminatedUnion('type', [
  z.object({ type: z.literal('reply'), title: Title, payload: z.string().trim().min(1).max(1000) }),
  z.object({ type: z.literal('link'), title: Title, url: WebUrl }),
  z.object({
    type: z.literal('call'),
    title: Title,
    phone: z.string().regex(/^\+?\d{6,15}$/, 'a phone number such as +97699112233'),
  }),
]);

export type ReplyButton = z.infer<typeof ReplyButton>;

/** The most buttons Messenger and Instagram show under a message or a card. */
export const MAX_BUTTONS = 3;

/** The most cards one carousel shows. */
export const MAX_CARDS = 10;

/** The most quick replies one message takes. */
export const MAX_QUICK_REPLIES = 13;

/**
 * What a message shows besides its text and files: a core agent's blocks (`AgentBlock`), what an
 * automation's reply on Messenger or Instagram shows, and a form submission's answers. A `card`
 * has a picture, a title and its own buttons, and cards in a row go as one carousel; `buttons` go
 * under the message's text; `quick_replies` are choices the customer taps instead of typing, gone
 * once one is tapped; `form` is the form's title and each question's label with its answer, as
 * the visitor sent them; `poll` is a poll the customer or the team posted, whose question is the message's
 * text, with each answer's votes so far.
 */
export const MessageBlock = z.discriminatedUnion('kind', [
  ...AgentBlock.options,
  z.object({
    kind: z.literal('card'),
    title: Title,
    text: z.string().trim().max(500).nullable().default(null),
    imageUrl: WebUrl.nullable().default(null),
    url: WebUrl.nullable().default(null),
    buttons: z.array(ReplyButton).max(MAX_BUTTONS).default([]),
  }),
  z.object({ kind: z.literal('buttons'), buttons: z.array(ReplyButton).min(1).max(MAX_BUTTONS) }),
  z.object({
    kind: z.literal('quick_replies'),
    replies: z
      .array(z.object({ title: Title, payload: z.string().trim().min(1).max(1000) }))
      .min(1)
      .max(MAX_QUICK_REPLIES),
  }),
  z.object({
    kind: z.literal('form'),
    title: z.string(),
    answers: z.array(z.object({ label: z.string(), value: z.unknown() })),
  }),
  z.object({
    kind: z.literal('poll'),
    answers: z.array(
      z.object({
        id: z.number(),
        text: z.string(),
        emoji: z.string().nullable(),
        votes: z.number(),
      }),
    ),
    /** Whether a voter may pick several answers. */
    multiple: z.boolean(),
    /** When voting ends, as the provider gives it, or null for never. */
    endsAt: z.string().nullable(),
    /** Whether the votes are final. */
    closed: z.boolean(),
  }),
]);

export type MessageBlock = z.infer<typeof MessageBlock>;

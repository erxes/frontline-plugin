import { z } from 'zod';
import type { MessageBlock } from '#/db/blocks.ts';
import type { Tx } from '#/db/client.ts';
import type { StoredFile } from '#/db/table.ts';
import { PROVIDER_ADAPTERS } from '../integrations/adapters.ts';
import { CALL_ADAPTERS } from '../integrations/providers/call/record.ts';
import { messenger } from '../messenger/adapter.ts';

/** A member's reply on its way to the customer, as its adapter gets it. */
export type Outgoing = {
  integration: { id: string; config: Record<string, unknown> };
  conversation: { id: string; externalId: string | null; customerId: string };
  message: {
    id: string;
    content: string;
    /** The member's rich text, or null for plain text. */
    html: string | null;
    attachments: StoredFile[];
    /** What a core agent or an automation showed with the text, for a provider that can show them. */
    blocks: MessageBlock[];
    userId: string | null;
    /** What the adapter keeps on its own messages, such as a new mail's subject. */
    providerData: Record<string, unknown> | null;
  };
};

/** The provider's sign that an answer is coming, such as three dots, shown again every `everyMs`. */
export type Typing = { everyMs: number; show: () => Promise<unknown> };

/**
 * One kind of integration: how the inbox reaches its customers. Inbox code calls these and never
 * names a provider. Inbound messages come the other way, through `receive` (`receive.ts`).
 */
export type Adapter = {
  /** The integration's `kind`. */
  kind: string;
  label: string;
  /** The integration's `config`, as the adapter reads and writes it. */
  config: z.ZodType<Record<string, unknown>>;
  /**
   * Sends a reply once it commits, retried by core as the `messages.send` job. It reads what the
   * provider needs in `tx` and returns the call to the provider, which the caller makes once `tx`
   * ends and which gives the provider's message id. `record` keeps the ids of the parts of a reply
   * sent in parts, which come back in `providerData.parts`. Without it a reply is delivered when
   * it commits: the messenger's visitors read theirs from the inbox.
   */
  send?: (
    tx: Tx,
    outgoing: Outgoing,
  ) => Promise<
    (record: (sent: string[]) => Promise<void>) => Promise<{ externalId: string | null }>
  >;
  /**
   * Changes a sent reply's text at the provider. Like `send`, it reads in `tx` and returns the
   * provider's call, which gives the provider's ids of the messages the reply is now. Without it
   * a member's edit shows in erxes only.
   */
  edit?: (
    tx: Tx,
    reply: Omit<Outgoing, 'message'> & {
      externalId: string;
      providerData: Record<string, unknown> | null;
      text: string;
      hasFiles: boolean;
    },
  ) => Promise<() => Promise<string[]>>;
  /**
   * Puts the team's reaction on a message at the provider: `emoji` is the one a member added or
   * took back, `emojis` the team's on the message after it. Like `send`, it reads in `tx` and
   * returns the provider's call. Without it members don't react.
   */
  react?: (
    tx: Tx,
    reaction: Omit<Outgoing, 'message'> & {
      message: { externalId: string | null; providerData: Record<string, unknown> | null };
      emoji: string;
      emojis: string[];
    },
  ) => Promise<() => Promise<void>>;
  /**
   * Shows the customer that an answer is coming. Like `send`, it reads in `tx` and returns the
   * provider's call; null, or none, for a provider that shows nothing.
   */
  typing?: (
    tx: Tx,
    waiting: Omit<Outgoing, 'message'> & { orgId: string },
  ) => Promise<Typing | null>;
  /** Whether its customers see a survey message and vote on it, as the messenger's visitors do. */
  surveys?: boolean;
  /** Supports structured location and button replies. */
  structured?: boolean;
  /** Apply early receipts or record a final failure in the settlement transaction. */
  settled?: (tx: Tx, orgId: string, messageId: string, error?: unknown) => Promise<void>;
  /** Its conversations take internal notes only: a phone call has no thread to answer in. */
  notesOnly?: boolean;
  /**
   * Frontline makes its integrations itself, one per channel (`managedIntegration`), the first
   * time a conversation needs one; `integrations.create` refuses it.
   */
  managed?: boolean;
};

/**
 * Conversations brought over from an old inbox whose account isn't connected here: history to read
 * and take notes on, with no customer at the other end to answer (`import.ts`).
 */
export const imported = {
  kind: 'imported',
  label: 'Imported history',
  config: z.object({}),
  notesOnly: true,
  managed: true,
} satisfies Adapter;

/**
 * A form's submissions, each a conversation of the form's channel showing the answers
 * (`forms/conversations.ts`). The visitor left no thread to answer in, so it takes notes only.
 */
export const formAdapter = {
  kind: 'form',
  label: 'Forms',
  config: z.object({}),
  notesOnly: true,
  managed: true,
} satisfies Adapter;

/** Every adapter, by kind. */
export const ADAPTERS: ReadonlyMap<string, Adapter> = new Map(
  [messenger, ...PROVIDER_ADAPTERS, ...CALL_ADAPTERS, imported, formAdapter].map((adapter) => [
    adapter.kind,
    adapter,
  ]),
);

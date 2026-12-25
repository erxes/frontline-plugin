import { convert } from 'html-to-text';
import { z } from 'zod';
import { ReplyOptions } from '#/modules/inbox/replyOptions.ts';
import {
  AccountRefused,
  defineProvider,
  inOrder,
  SendRejected,
  SendUnconfirmed,
  type AccountRow,
  type OutboundMessage,
} from '../../provider.ts';
import { ProviderRefused } from '../../providerApi.ts';
import { botText } from '../botText.ts';
import { graph, Secret, selectedPhone, Settings, validateToken } from './graph.ts';
import { upload } from './media.ts';
import { disconnectNumber, restoreSubscription } from './ownership.ts';
import { linkPart, previousParts } from './receipts.ts';

const Sent = z.object({ messages: z.array(z.object({ id: z.string().min(1) })).min(1) });

const marks: Record<string, string> = {
  strong: '*',
  b: '*',
  i: '_',
  em: '_',
  s: '~',
  del: '~',
  code: '`',
  pre: '```',
};

const formatted = (html: string) =>
  convert(html, {
    wordwrap: false,
    selectors: Object.keys(marks).map((selector) => ({ selector, format: 'marked' })),
    formatters: {
      marked: (node, walk, builder) => {
        const mark = marks[node.name ?? ''] ?? '';
        builder.addInline(mark);
        walk(node.children, builder);
        builder.addInline(mark);
      },
    },
  }).trim();

/** Slice by Unicode code point, preferring the last whole word that fits. */
const split = (text: string) => {
  const chars = Array.from(text);
  const chunks: string[] = [];
  let start = 0;

  while (start < chars.length) {
    let end = Math.min(start + 4096, chars.length);

    if (end < chars.length) {
      const space = chars.slice(start, end).findLastIndex((c) => /\s/u.test(c));

      if (space >= 0) end = start + space + 1;
    }

    const chunk = chars.slice(start, end).join('').trim();

    if (chunk) chunks.push(chunk);
    start = end;
  }

  return chunks;
};

const contents = (message: OutboundMessage): Record<string, unknown>[] => {
  const template = message.providerData?.template;

  if (template) return [{ type: 'template', template }];

  const { latitude, longitude, replyButtons } = ReplyOptions.parse(message.providerData ?? {});

  if (latitude !== undefined && longitude !== undefined)
    return [{ type: 'location', location: { latitude, longitude, name: message.text } }];

  if (replyButtons)
    return [
      {
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: message.text },
          action: {
            buttons: replyButtons.map((title, index) => ({
              type: 'reply',
              reply: { id: String(index + 1), title },
            })),
          },
        },
      },
    ];
  const text = message.html && !message.byBot ? formatted(message.html) : botText(message);

  return split(text).map((body) => ({ type: 'text', text: { body } }));
};

const dispatch = async (
  row: AccountRow,
  token: string,
  messageId: string,
  position: number,
  json: Record<string, unknown>,
) => {
  try {
    const sent = Sent.parse(await graph(token).post(`${row.externalId}/messages`, { json }).json());
    const wamid = sent.messages[0]?.id;

    if (!wamid) throw new Error('WhatsApp returned no message ID');
    await linkPart(row, messageId, position, wamid);

    return wamid;
  } catch (error) {
    if (error instanceof AccountRefused) throw error;

    if (error instanceof ProviderRefused && error.status >= 400) {
      if (error.status >= 500 || error.status === 429 || error.status === 408) throw error;
      throw new SendRejected(error.message, { cause: error });
    }

    throw new SendUnconfirmed('Could not confirm WhatsApp delivery', { cause: error });
  }
};

export const whatsapp = defineProvider({
  name: 'whatsapp',
  Config: Settings,
  Secret,
  check: async ({ row, config, secret }) => {
    await validateToken(secret.token, config.wabaId);
    const phone = await selectedPhone(secret.token, config.wabaId, row.externalId);

    return phone.status === 'CONNECTED'
      ? null
      : 'Reconnect this WhatsApp number to complete registration.';
  },
  repair: async ({ row, config, secret }) => {
    await validateToken(secret.token, config.wabaId);
    const phone = await selectedPhone(secret.token, config.wabaId, row.externalId);

    if (phone.status !== 'CONNECTED')
      throw new AccountRefused('Reconnect this WhatsApp number to complete registration.');
    await restoreSubscription(row, secret.token, phone);
  },
  disconnect: disconnectNumber,
  send: async ({ row, config, secret: { token } }, message) => {
    const { messageId, threadId } = message;

    if (threadId !== message.to) throw new SendRejected('Check the WhatsApp recipient.');

    const recipient = threadId.startsWith(`${config.wabaId}:`)
      ? { recipient: threadId.slice(config.wabaId.length + 1) }
      : { to: threadId };

    const pending = [
      ...contents(message).map((payload) => async () => payload),
      ...message.attachments.map((file) => () => upload(row.orgId, token, row.externalId, file)),
    ];

    const previous = await previousParts(row, messageId);

    const [first] = await inOrder(
      pending.map((build, position) => ({ build, position })),
      async ({ build, position }) => {
        const existing = previous.get(position);

        if (existing) return existing;

        const json = {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          ...recipient,
          ...(position === 0 && message.quotedId && { context: { message_id: message.quotedId } }),
          ...(await build()),
        };

        return dispatch(row, token, messageId, position, json);
      },
    );

    if (!first) throw new SendRejected('Write a message or attach a supported file.');

    return first;
  },
});

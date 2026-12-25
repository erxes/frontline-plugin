import { z } from 'zod';
import { deliverInbound, deliverReactions } from '../../inbound.ts';
import type { AccountRow } from '../../provider.ts';
import { openSecret } from '../../secrets.ts';
import { keepAd } from '../conversationAds.ts';
import { adContext, recordClicks, whatsappAdOf } from '../metaReferrals.ts';
import { MetaId, Secret } from './graph.ts';
import { senderKey } from './identity.ts';
import { inboundFile } from './media.ts';
import { originalId } from './receipts.ts';

const BusinessUserId = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[^\s\p{Cc}]+$/u);

const Contact = z.object({
  wa_id: MetaId.optional(),
  user_id: BusinessUserId.optional(),
  profile: z.object({ name: z.string().optional() }).optional(),
});

const Shared = z.object({
  name: z.object({ formatted_name: z.string().optional() }).optional(),
  phones: z.array(z.object({ phone: z.string().optional() })).optional(),
  emails: z.array(z.object({ email: z.string().optional() })).optional(),
});

const Reply = z.object({ title: z.string() });

const Message = z.looseObject({
  id: z.string().min(1),
  from: MetaId.optional(),
  from_user_id: BusinessUserId.optional(),
  timestamp: z.string().optional(),
  type: z.string().min(1),
  context: z.object({ id: z.string().optional() }).optional(),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string() }).optional(),
  interactive: z
    .object({
      button_reply: Reply.optional(),
      list_reply: Reply.optional(),
      nfm_reply: z.object({ body: z.string().optional() }).optional(),
    })
    .optional(),
  location: z
    .object({
      latitude: z.number(),
      longitude: z.number(),
      name: z.string().optional(),
      address: z.string().optional(),
    })
    .optional(),
  contacts: z.array(Shared).optional(),
  reaction: z.object({ message_id: z.string(), emoji: z.string().optional() }).optional(),
  /** The click-to-WhatsApp ad the customer wrote from. */
  referral: z.unknown().optional(),
});

const Media = z.object({
  id: MetaId,
  mime_type: z.string(),
  filename: z.string().optional(),
  caption: z.string().optional(),
});

const mediaKinds = new Set(['image', 'video', 'audio', 'document', 'sticker']);

const description = (message: z.infer<typeof Message>) => {
  const { location, interactive, contacts } = message;

  if (location)
    return [
      location.name,
      location.address,
      `https://maps.google.com/?q=${location.latitude},${location.longitude}`,
    ]
      .filter(Boolean)
      .join('\n');

  if (contacts)
    return contacts
      .map((c) =>
        [
          c.name?.formatted_name,
          ...(c.phones ?? []).map((p) => p.phone),
          ...(c.emails ?? []).map((e) => e.email),
        ]
          .filter(Boolean)
          .join(' · '),
      )
      .join('\n');

  return (
    message.text?.body ??
    message.button?.text ??
    interactive?.button_reply?.title ??
    interactive?.list_reply?.title ??
    interactive?.nfm_reply?.body ??
    `[WhatsApp ${message.type}]`
  );
};

const sender = async (
  row: AccountRow,
  message: z.infer<typeof Message>,
  contacts: unknown[],
  wabaId: string,
) => {
  const contact = contacts
    .map((c) => Contact.safeParse(c).data)
    .find(
      (c) =>
        c &&
        ((message.from && c.wa_id === message.from) ||
          (message.from_user_id && c.user_id === message.from_user_id)),
    );

  const phone = message.from ?? contact?.wa_id;
  const user = message.from_user_id ?? contact?.user_id;
  const externalId = await senderKey(row, phone, user && `${wabaId}:${user}`);

  return (
    externalId && {
      externalId,
      name: contact?.profile?.name || (phone ? `+${phone}` : 'WhatsApp contact'),
      phone: phone && `+${phone}`,
    }
  );
};

export const receiveMessage = async (
  row: AccountRow,
  wabaId: string,
  raw: unknown,
  contacts: unknown[],
) => {
  const message = Message.safeParse(raw).data;

  if (!message) return;
  const author = await sender(row, message, contacts, wabaId);

  if (!author) return;
  const threadId = author.externalId;

  if (message.reaction) {
    const { message_id, emoji } = message.reaction;
    const messageId = await originalId(row, message_id);
    await deliverReactions(row, [{ threadId, messageId, author, emojis: emoji ? [emoji] : [] }]);

    return;
  }

  const time = Number(message.timestamp) * 1000;
  const occurredAt = time > 0 && time <= Date.now() + 300000 ? new Date(time) : undefined;

  const media = mediaKinds.has(message.type)
    ? Media.safeParse(message[message.type]).data
    : undefined;

  const files = media
    ? [
        inboundFile(
          openSecret(row.orgId, row.secret, Secret).token,
          row.externalId,
          media,
          occurredAt,
        ),
      ]
    : [];

  const ad = whatsappAdOf(message.referral);
  const click = ad && { ad, timestamp: time };

  if (click) await recordClicks(row, [{ ...click, senderId: threadId }]);

  await deliverInbound(row, [
    {
      threadId,
      author,
      messageId: message.id,
      quotedId: message.context?.id && (await originalId(row, message.context.id)),
      text: media ? (media.caption ?? '') : description(message),
      attachments: [],
      files,
      occurredAt,
      // Keep Meta's fields separate from the inbox's mail headers and agent markers.
      providerData: { whatsapp: raw },
      forAgent: message.type === 'text',
      agentContext: adContext(row, threadId, time, ad),
      kept: keepAd(row, threadId, time, click),
    },
  ]);
};

import { StickerFormatType } from 'discord-api-types/v10';
import { z } from 'zod';
import type { MessageBlock } from '#/db/blocks.ts';
import { downloadFile, FileRefused } from '#/modules/files.ts';
import type { InboundFile } from '../provider.ts';

const Mention = z.object({
  id: z.string(),
  username: z.string(),
  global_name: z.string().nullish(),
  member: z.object({ nick: z.string().nullish() }).optional(),
});

const Embed = z.object({
  type: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  url: z.string().optional(),
  author: z.object({ name: z.string() }).optional(),
  image: z.object({ url: z.string() }).optional(),
  thumbnail: z.object({ url: z.string() }).optional(),
  fields: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
});

/** What a message says and carries, which a forwarded one repeats. */
const Content = z.object({
  content: z.string(),
  mentions: z.array(Mention),
  attachments: z.array(
    z.object({ filename: z.string(), content_type: z.string().optional(), url: z.string() }),
  ),
  sticker_items: z
    .array(z.object({ id: z.string(), name: z.string(), format_type: z.number() }))
    .optional(),
});

/** A message's content, and the message it answers or the copies of the ones it forwards. */
export const DiscordContent = Content.extend({
  message_reference: z
    .object({ type: z.number().optional(), message_id: z.string().optional() })
    .optional(),
  message_snapshots: z
    .array(
      z.object({
        message: Content.extend({ embeds: z.array(Embed), timestamp: z.string() }),
      }),
    )
    .optional(),
});

type Content = z.infer<typeof Content>;

/**
 * Discord's markup as a person reads it: names for the people it mentions. A message doesn't name
 * the roles and channels it mentions.
 */
const readable = ({ content, mentions }: Content) => {
  const names = new Map(
    mentions.map((user) => [user.id, user.member?.nick ?? user.global_name ?? user.username]),
  );

  return content
    .replaceAll(/<@!?(\d+)>/g, (_, id: string) => `@${names.get(id) ?? 'unknown-user'}`)
    .replaceAll(/<@&\d+>/g, '@role')
    .replaceAll(/<#\d+>/g, '#channel')
    .replaceAll(/<a?(:\w+:)\d+>/g, '$1')
    .replaceAll(/<t:(-?\d{1,11})(?::[a-zA-Z])?>/g, (_, seconds: string) =>
      new Date(Number(seconds) * 1000).toISOString().replace(/T(.{5}).*/, ' $1 UTC'),
    )
    .trim();
};

const fileAt = (name: string, contentType: string, url: string): InboundFile => ({
  name,
  contentType,
  bytes: async () => (await downloadFile(url, 'Discord')).bytes(),
});

const LOTTIE: number = StickerFormatType.Lottie;

/** An animation's bytes, refused unless they are JSON: the thread's player crashes on others. */
const animationOf = async (file: InboundFile) => {
  const bytes = await file.bytes();

  try {
    JSON.parse(new TextDecoder().decode(bytes));
  } catch (cause) {
    throw new FileRefused(`${file.name} is not an animation`, { cause });
  }

  return bytes;
};

/** The files Discord draws stickers from; every other format is a PNG. */
const STICKERS = new Map<number, { host: string; extension: string; type: string }>([
  [LOTTIE, { host: 'cdn.discordapp.com', extension: 'json', type: 'video/lottie+json' }],
  [StickerFormatType.GIF, { host: 'media.discordapp.net', extension: 'gif', type: 'image/gif' }],
]);

const PNG = { host: 'media.discordapp.net', extension: 'png', type: 'image/png' };

const stickerFile = (sticker: NonNullable<Content['sticker_items']>[number]) => {
  const { host, extension, type } = STICKERS.get(sticker.format_type) ?? PNG;

  const file = fileAt(
    `${sticker.name}.${extension}`,
    type,
    `https://${host}/stickers/${sticker.id}.${extension}`,
  );

  return sticker.format_type === LOTTIE ? { ...file, bytes: () => animationOf(file) } : file;
};

const filesOf = ({ attachments, sticker_items: stickers = [] }: Content) => [
  ...attachments.map((file) =>
    fileAt(file.filename, file.content_type ?? 'application/octet-stream', file.url),
  ),
  ...stickers.map(stickerFile),
];

/** The address when a card can hold it: an embed's may be `attachment://` or any length. */
const webUrl = (url: string | undefined) =>
  url && url.length <= 2000 && /^https?:$/.test(URL.parse(url)?.protocol ?? '') ? url : null;

/** A bot's embed as a card. The inbox previews links itself, so Discord's own previews are left out. */
const cardsOf = (embeds: z.infer<typeof Embed>[]): MessageBlock[] =>
  embeds
    .filter((embed) => embed.type === 'rich')
    .map((embed) => {
      const text = [
        embed.description,
        ...(embed.fields ?? []).map((field) => `${field.name}: ${field.value}`),
      ]
        .filter(Boolean)
        .join('\n');

      return {
        kind: 'card',
        title: (embed.title ?? embed.author?.name ?? '').trim().slice(0, 200) || 'Discord',
        text: text.slice(0, 500) || null,
        imageUrl: webUrl(embed.image?.url ?? embed.thumbnail?.url),
        url: webUrl(embed.url),
        buttons: [],
      };
    });

/** What a message without text of its own is, for the conversation list and a quote. */
const nameOf = ({ sticker_items: stickers = [] }: Content, voice: boolean) => {
  if (voice) return 'Voice message';

  return stickers[0] ? `Sticker · ${stickers[0].name}` : '';
};

/**
 * What a Discord message says and carries, in the inbox's terms. `own` is the customer's own
 * words. A forward has none: it reads as the message it forwards, marked as forwarded.
 */
export const contentOf = (message: z.infer<typeof DiscordContent>, voice: boolean) => {
  const forwarded = message.message_snapshots?.[0]?.message;
  const own = readable(message);
  const text = own || nameOf(message, voice);

  if (!forwarded)
    return {
      own,
      text,
      files: filesOf(message),
      blocks: [],
      // A reference of any type but 0 is a forward.
      quotedId: message.message_reference?.type ? undefined : message.message_reference?.message_id,
    };

  const blocks: MessageBlock[] = [
    { kind: 'forwarded', sentAt: forwarded.timestamp },
    ...cardsOf(forwarded.embeds),
  ];

  return {
    own,
    text: text || readable(forwarded) || nameOf(forwarded, false) || 'Forwarded a message',
    files: [...filesOf(message), ...filesOf(forwarded)],
    blocks,
    quotedId: undefined,
  };
};

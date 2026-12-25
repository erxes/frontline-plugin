import { z } from 'zod';
import { config } from '#/config.ts';
import type { StoredFile } from '#/db/table.ts';
import { attachedFile, FileRefused } from '#/modules/files.ts';
import { AccountRefused, SendRejected, type InboundFile } from '../../provider.ts';
import { providerApi, ProviderRefused } from '../../providerApi.ts';
import { formats, mime, kind, limit, accepted } from './formats.ts';
import { graph, MetaId } from './graph.ts';

const cleanName = (name: string, type: string) => {
  const base =
    name
      .split(/[\\/]/)
      .at(-1)
      ?.replaceAll(/[^\p{L}\p{N}_. -]/gu, '_')
      .trim()
      .slice(0, 200) || 'attachment';

  const extension = formats[type] ?? 'bin';

  return base.toLowerCase().endsWith(`.${extension}`) ? base : `${base}.${extension}`;
};

const MediaInfo = z.object({
  url: z.url(),
  mime_type: z.string(),
  file_size: z.coerce.number().int().positive(),
});

const download = async (token: string, phoneId: string, id: string, type: string) => {
  if (!Object.hasOwn(formats, type)) throw new FileRefused('Unsupported WhatsApp media type');

  const info = MediaInfo.parse(
    await graph(token)
      .get(id, { searchParams: { phone_number_id: phoneId } })
      .json(),
  );

  const url = new URL(info.url);

  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'lookaside.fbsbx.com' ||
    url.username ||
    url.password ||
    url.port
  )
    throw new FileRefused('Unexpected WhatsApp download origin');

  if (mime(info.mime_type) !== type || info.file_size > limit(type))
    throw new FileRefused('Invalid WhatsApp media type or size');

  const response = await providerApi({
    name: 'WhatsApp media',
    timeout: config.outboundMs * 4,
    redirect: 'error',
  }).get(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(config.outboundMs * 4),
  });

  const actual = mime(response.headers.get('content-type') ?? '');

  if (!response.body || (actual !== type && actual !== 'application/octet-stream'))
    throw new FileRefused('Unexpected WhatsApp media content type');
  const chunks: Uint8Array[] = [];
  let size = 0;

  for await (const chunk of response.body) {
    if (!(chunk instanceof Uint8Array)) throw new FileRefused('Unexpected media stream');
    size += chunk.length;

    if (size > info.file_size) throw new FileRefused('Oversized WhatsApp media');
    chunks.push(chunk);
  }

  if (size !== info.file_size) throw new Error('Incomplete WhatsApp media download');

  return Buffer.concat(chunks);
};

export const inboundFile = (
  token: string,
  phoneId: string,
  media: { id: string; mime_type: string; filename?: string },
  at?: Date,
): InboundFile => {
  const contentType = mime(media.mime_type);

  return {
    name: cleanName(media.filename ?? media.id, contentType),
    contentType,
    bytes: async () => {
      try {
        return await download(token, phoneId, media.id, contentType);
      } catch (error) {
        const permanent =
          error instanceof ProviderRefused &&
          error.status < 500 &&
          ![408, 429].includes(error.status);

        if (
          permanent ||
          error instanceof AccountRefused ||
          (at && Date.now() - at.getTime() > 3600000)
        )
          throw new FileRefused('WhatsApp file unavailable', { cause: error });
        throw error;
      }
    },
  };
};

const Uploaded = z.object({ id: MetaId });

export const upload = async (
  orgId: string,
  token: string,
  phone: string,
  attachment: StoredFile,
) => {
  if (attachment.type && !accepted(attachment.type, attachment.size))
    throw new SendRejected('Check the file format and size before sending.');
  const file = await attachedFile(orgId, attachment);
  const type = mime(file.type);

  if (!accepted(type, file.size))
    throw new SendRejected('Check the file format and size before sending.');
  const body = new FormData();
  const filename = cleanName(file.name, type);
  body.append('messaging_product', 'whatsapp');
  body.append('type', type);
  body.append('file', file, filename);
  const { id } = Uploaded.parse(await graph(token).post(`${phone}/media`, { body }).json());
  const category = kind(type);

  return { type: category, [category]: { id, ...(category === 'document' && { filename }) } };
};

import { Readable } from 'node:stream';
import { type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { config } from '#/config.ts';
import { core, refusedByCore } from '#/core.ts';
import { fileIdOf } from '#/coreFile.ts';
import { providerApi, ProviderRefused } from './integrations/providerApi.ts';
import { Attachment, type StoredFile } from '#/db/table.ts';
import { readToken, signToken } from './tokens.ts';

/** A file that whoever holds it, or core's storage, won't give or take: trying again won't help. */
export class FileRefused extends Error {}

/** The answers that may pass on a later try: a timeout, too many requests, or a server's fault. */
const passesLater = (status: number) => status === 408 || status === 429 || status >= 500;

/** `error` as `FileRefused` when it is a refusal a later try won't change. */
const refusedFile = (error: unknown) =>
  error instanceof ProviderRefused && !passesLater(error.status)
    ? new FileRefused(error.message, { cause: error })
    : error;

/**
 * The file a provider holds at `url`, typed as the provider answers. Any other 4xx is
 * `FileRefused`.
 */
export const downloadFile = (url: string, from: string) =>
  providerApi({ name: from, timeout: 4 * config.outboundMs, totalTimeout: 4 * config.outboundMs })
    .get(url)
    .blob()
    .catch((error: unknown) => {
      throw refusedFile(error);
    });

/** Core's storage, at the addresses core gives for a file's upload and download. */
const storage = providerApi({ name: "Core's storage", baseUrl: config.coreUrl });

/** A file to store: a signed-out visitor's upload, or what a provider or the PBX holds. */
const Upload = z.object({
  /** The file's name, URI-encoded, since a header carries only ASCII. */
  name: z
    .string()
    .min(1)
    .max(1500)
    .transform((name) => decodeURIComponent(name).trim().slice(0, 500)),
  contentType: z.string().min(1).max(200),
  bytes: z
    .custom<Uint8Array>((value) => value instanceof Uint8Array)
    .refine((bytes) => bytes.length > 0, 'Send the file'),
});

const NAME_LENGTH = 255;

const uploadName = (name: string) => {
  if (name.trim().length <= NAME_LENGTH) return name;

  const line = name.replaceAll(/\s+/g, ' ').trim();
  const extension = /\.\w{1,10}$/.exec(line)?.[0] ?? '';
  const start = line.slice(0, NAME_LENGTH - extension.length).replace(/[\uD800-\uDBFF]$/, '');

  return start + extension;
};

/**
 * Stores `bytes` as a file of the organisation in core, and gives it as records keep their files
 * (`Attachment`). Core refuses a type or a size the organisation's file settings don't allow, as
 * `FileRefused`; any other failure may pass on a later try.
 */
export const storeFile = async (
  orgId: string,
  { name: fullName, contentType, bytes }: z.output<typeof Upload>,
) => {
  const files = core.forOrg(orgId).files;
  const name = uploadName(fullName);

  const { file, upload } = await files
    .createUpload({ name, contentType, size: bytes.length })
    .catch((error: unknown) => {
      throw refusedByCore(error) && error instanceof Error ? new FileRefused(error.message) : error;
    });

  await storage(upload.url, { method: upload.method, headers: upload.headers, body: bytes }).catch(
    (error: unknown) => {
      throw refusedFile(error);
    },
  );

  const ready = await files.complete({ id: file.id });

  return { url: ready.url, name: ready.name, type: ready.contentType, size: ready.size };
};

/**
 * A file of the organisation from core: its name and type, and its bytes as core streams them.
 * Core has `config.outboundMs` to start answering; the stream itself takes as long as it takes.
 */
export const readFile = async (orgId: string, id: string) => {
  const file = await core.forOrg(orgId).files.get({ id });

  if (!file.downloadUrl) return null;

  const answer = await storage.get(file.downloadUrl);

  if (!answer.body) throw new Error("Core's storage sent no file");

  return { name: file.name, contentType: file.contentType, size: file.size, body: answer.body };
};

/**
 * A file a member attached to what a provider sends, read whole from core with the name it was
 * attached by: providers get its bytes, never its address. Throws for a file core doesn't hold or
 * one at any other address, so the reply fails rather than goes without it.
 */
export const attachedFile = async (orgId: string, file: StoredFile) => {
  const id = fileIdOf(file.url);
  const read = id ? await readFile(orgId, id) : null;

  if (!read) throw new Error(`No file in core's storage at ${file.url}`);

  return new File([await new Response(read.body).arrayBuffer()], file.name, {
    type: read.contentType,
  });
};

/** How the address core gives its file `id` ends. */
export const downloadPath = (id: string) => `/files/${id}/download`;

/** Whether the text `value` ends with `ending`. */
export const endsWith = (value: SQL, ending: string) =>
  sql`right(${value}, ${ending.length}) = ${ending}`;

/** Whether the attachments in `column` name the core file `id`, at the address core gives it. */
export const carries = (column: AnyPgColumn | SQL, id: string) =>
  sql`exists (
    select 1 from jsonb_array_elements(${column}) file
    where ${endsWith(sql`file->>'url'`, downloadPath(id))}
  )`;

/**
 * Streams a file read from core to a signed-out visitor, cached as `cacheControl` says: an image
 * shows inline, anything else downloads, and nothing in it runs.
 */
export const sendFile = (
  res: Response,
  file: NonNullable<Awaited<ReturnType<typeof readFile>>>,
  cacheControl: string,
) => {
  res.set({
    'content-type': file.contentType,
    'content-length': String(file.size),
    'cache-control': cacheControl,
    'x-content-type-options': 'nosniff',
    'content-security-policy':
      "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
  });

  if (file.contentType.startsWith('image/')) res.set('content-disposition', 'inline');
  else res.attachment(file.name);

  Readable.fromWeb(file.body).pipe(res);
};

/** The most a signed-out visitor uploads at once; core's file settings may allow less. */
const MAX_BYTES = 25 * 1024 * 1024;

/** Reads a signed-out upload's body as bytes. */
export const rawUpload = express.raw({ type: () => true, limit: MAX_BYTES });

/** The file a signed-out visitor sends: its bytes, named in `x-file-name`. */
export const uploadOf = (req: Request) => {
  const bytes: unknown = req.body;

  return Upload.parse({
    name: req.get('x-file-name'),
    contentType: req.get('content-type'),
    bytes,
  });
};

/**
 * A signed receipt for a file a signed-out visitor uploaded, for `owner`: the visitor or form
 * that may attach it. What they send attaches files by receipt only, never by address, so it
 * carries only files they uploaded.
 */
export const receiptOf = (owner: string, file: Attachment) =>
  signToken('file receipts', { file }, '1d', owner);

const Receipt = z.object({ file: Attachment });

/**
 * The files `receipts` name for `owner` (or any of several), or null when any is forged, expired
 * or someone else's.
 */
export const filesOf = async (owner: string | string[], receipts: string[]) => {
  const owners = [owner].flat();

  const readAs = async (receipt: string) => {
    const read = await Promise.all(
      owners.map((each) => readToken('file receipts', receipt, Receipt, each)),
    );

    return read.find((found) => found !== null)?.file ?? null;
  };

  const files = await Promise.all(receipts.map(readAs));

  const good = files.filter((file) => file !== null);

  return good.length === receipts.length ? good : null;
};

/** A file a visitor uploaded, and the receipt they attach it by. */
export type Uploaded = Attachment & { receipt: string };

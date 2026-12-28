import type { StoredFile } from '#/db/table.ts';
import { logger } from '#/logger.ts';
import { FileRefused, storeFile } from '../files.ts';
import { markRefused } from './health.ts';
import type { AccountRow, InboundFile } from './provider.ts';

/** A file kept in core's storage, or the name of one the provider or core refused. */
type Kept = StoredFile | string;

/**
 * Keeps the files of message `messageId` that the provider holds in core's storage; one that is
 * there already stays as it is. A refused file is logged and comes back as its name. Any other
 * failure throws.
 */
export const keepFiles = (
  row: AccountRow,
  messageId: string,
  files: (InboundFile | StoredFile)[],
): Promise<Kept[]> =>
  Promise.all(
    files.map(async (file) => {
      if ('url' in file) return file;

      return file
        .bytes()
        .then((bytes) =>
          storeFile(row.orgId, { name: file.name, contentType: file.contentType, bytes }),
        )
        .catch(async (error: unknown) => {
          if (!(error instanceof FileRefused)) throw error;

          await markRefused(row, error);

          logger.warn(
            { err: error, accountId: row.id, messageId, file: file.name },
            'inbound file not kept',
          );

          return file.name;
        });
    }),
  );

/** `text` with its kept files; the text names the refused ones, so the member knows of them. */
export const textWith = (text: string, files: Kept[]) => ({
  content: [
    text,
    ...files.flatMap((file) => (typeof file === 'string' ? `[${file} could not be saved]` : [])),
  ]
    .filter(Boolean)
    .join('\n\n'),
  attachments: files.filter((file) => typeof file !== 'string'),
});

import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { Attachment } from '~/shared/Files.tsx';

/** A file dropped on the page until its text is taken, or why it isn't. */
export type IncomingFile = { id: string; file: File; stored: boolean; error: string | null };

/** Files on their way in: each uploads, then `take` reads it, and it goes once that worked. */
export const useIncomingFiles = (take: (file: Attachment) => Promise<unknown>) => {
  const [files, setFiles] = useState<IncomingFile[]>([]);

  const removeFile = (id: string) =>
    setFiles((current) => current.filter((other) => other.id !== id));

  const change = (id: string, fields: Partial<IncomingFile>) =>
    setFiles((current) =>
      current.map((other) => (other.id === id ? { ...other, ...fields } : other)),
    );

  const read = useMutation({
    mutationFn: ({ file }: { id: string; file: Attachment }) => take(file),
    onSuccess: (_taken, { id }) => removeFile(id),
    onError: (error, { id }) => change(id, { error: error.message }),
  });

  return {
    files,
    addFiles: (added: File[]) =>
      setFiles((current) => [
        ...current.filter((other) => !other.error),
        ...added.map((file) => ({ id: crypto.randomUUID(), file, stored: false, error: null })),
      ]),
    removeFile,
    fileStored: (id: string, file: Attachment) => {
      change(id, { stored: true });
      read.mutate({ id, file });
    },
  };
};

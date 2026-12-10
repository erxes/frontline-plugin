import { fileIdOf } from '@frontline/api/core-file';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { z } from 'zod';
import { orpc } from '~/orpc.ts';
import { DraftAttachment, draftsOf, useDraft } from '~/shared/drafts.ts';
import type { Attachment } from '~/shared/Files.tsx';

/** A new article being written, one per topic, kept in the tab until it is saved or discarded. */
const articleDrafts = draftsOf(
  'article',
  z.object({
    title: z.string(),
    /** The category the member picked; null takes the page's. */
    categoryId: z.string().nullable(),
    isPrivate: z.boolean(),
    content: z.string(),
    attachments: z.array(DraftAttachment),
  }),
);

type ArticleDraft = z.infer<typeof articleDrafts.schema>;

const NO_ARTICLE: ArticleDraft = {
  title: '',
  categoryId: null,
  isPrivate: false,
  content: '',
  attachments: [],
};

/** The body without the empty paragraphs the editor leaves in one nobody wrote in. */
const bodyOf = (content: string) => content.replaceAll(/<p>(?:<br\s*\/?>)?<\/p>/g, '').trim();

/** Whether the member wrote anything that leaving would lose. */
const written = ({ title, content, attachments }: ArticleDraft) =>
  Boolean(title.trim() || bodyOf(content) || attachments.length);

/** A file dropped on the page until its text is in the article, or why it isn't. */
export type IncomingFile = { id: string; file: File; stored: boolean; error: string | null };

/**
 * The new article of the topic, and the files that fill it in: each uploads, then its text goes
 * after what is written and its name becomes the title of an article without one. The file itself
 * stays with the article's attachments.
 */
export const useNewArticle = (topicId: string) => {
  const { value, save, clear } = useDraft(articleDrafts, topicId, NO_ARTICLE);
  const [files, setFiles] = useState<IncomingFile[]>([]);
  const closed = useRef(false);

  const removeFile = (id: string) =>
    setFiles((current) => current.filter((other) => other.id !== id));

  const change = (id: string, fields: Partial<IncomingFile>) =>
    setFiles((current) =>
      current.map((other) => (other.id === id ? { ...other, ...fields } : other)),
    );

  const read = useMutation({
    mutationFn: ({ file }: { id: string; file: Attachment }) =>
      orpc.knowledgebase.articles.readFile.call({ fileId: fileIdOf(file.url) ?? '' }),
    onSuccess: ({ title, content }, { id, file }) => {
      removeFile(id);

      if (closed.current) return;

      save((current) => ({
        ...current,
        title: current.title.trim() ? current.title : title,
        content: bodyOf(current.content) ? current.content + content : content,
        attachments: [...current.attachments, file],
      }));
    },
    onError: (error, { id }) => change(id, { error: error.message }),
  });

  return {
    draft: value,
    written: written(value),
    edit: (fields: Partial<ArticleDraft>) => save((current) => ({ ...current, ...fields })),
    clear: () => {
      closed.current = true;
      clear();
    },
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

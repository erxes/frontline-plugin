import { fileIdOf } from '@frontline/api/core-file';
import { useRef } from 'react';
import { z } from 'zod';
import { orpc } from '~/orpc.ts';
import { DraftAttachment, draftsOf, useDraft } from '~/shared/drafts.ts';
import { useIncomingFiles } from './incomingFiles.ts';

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

/**
 * The new article of the topic, and the files that fill it in: each uploads, then its text goes
 * after what is written and its name becomes the title of an article without one. The file itself
 * stays with the article's attachments.
 */
export const useNewArticle = (topicId: string) => {
  const { value, save, clear } = useDraft(articleDrafts, topicId, NO_ARTICLE);
  const closed = useRef(false);

  const { files, addFiles, removeFile, fileStored } = useIncomingFiles(async (file) => {
    const { title, content } = await orpc.knowledgebase.articles.readFile.call({
      fileId: fileIdOf(file.url) ?? '',
    });

    if (!closed.current)
      save((current) => ({
        ...current,
        title: current.title.trim() ? current.title : title,
        content: bodyOf(current.content) ? current.content + content : content,
        attachments: [...current.attachments, file],
      }));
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
    addFiles,
    removeFile,
    fileStored,
  };
};

import { ORPCError } from '@orpc/server';
import { CONTENT_MAX } from './shared.ts';

/** A file's name as the article's title, without its extension. */
const titleOf = (name: string) => (name.replace(/\.\w+$/, '').trim() || name).slice(0, 200);

/**
 * The file's paragraphs. A PDF's lines wrap at the page's edge, so a blank line parts its
 * paragraphs; a Word document's line is a paragraph and a sheet's line a row. One endless
 * paragraph comes in pieces, so an article holds as many as fit.
 */
const paragraphsOf = (name: string, text: string) =>
  text
    .replaceAll('\0', '')
    .split(/\.pdf$/i.test(name) ? /\n\s*\n/ : '\n')
    .flatMap((paragraph) => paragraph.trim().match(/.{1,10000}/gsu) ?? []);

const asHtml = (paragraph: string) => {
  const text = paragraph.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

  const lines = text.split('\n').map((line) => line.trim());

  return `<p>${lines.filter(Boolean).join('<br>')}</p>`;
};

/** The text of a file as an article: its title, and its body as HTML, as much as one holds. */
const articleOf = (name: string, text: string) => {
  let content = '';

  for (const paragraph of paragraphsOf(name, text)) {
    const next = asHtml(paragraph);

    if (content.length + next.length > CONTENT_MAX) break;

    content += next;
  }

  return { title: titleOf(name), content };
};

const fileText = async (orgId: string, fileId: string): Promise<{ name: string; text: string }> => {
  throw new ORPCError('NOT_IMPLEMENTED', {
    message: "Core can't read files yet",
    data: { orgId, fileId },
  });
};

/**
 * The core file `fileId` of the organisation, read as an article: PDF, Word or Excel. Fails
 * with core's own words when it can't be read: a scan, a password, too large.
 */
export const articleFromFile = async (
  orgId: string,
  fileId: string,
): Promise<{ title: string; content: string }> => {
  const { name, text } = await fileText(orgId, fileId);

  return articleOf(name, text);
};

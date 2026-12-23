import { ORPCError } from '@orpc/server';
import { core } from '#/core.ts';
import { CONTENT_MAX } from './shared.ts';

/** A file's name as the article's title, without its extension. */
const titleOf = (name: string) => (name.replace(/\.\w+$/, '').trim() || name).slice(0, 200);

/** How a list's item starts, so it never goes on from the line above. */
const ITEM = /^(?:[-–•▪◦*]|\d+[.)])\s/;

/** A PDF's text with the lines that wrap at the page's edge, the longest ones, joined to the next. */
const unwrapped = (text: string) => {
  const lines = text.split('\n').map((line) => line.trim());
  const longest = lines.reduce((most, { length }) => Math.max(most, length), 0);
  const edge = Math.max(50, 0.7 * longest);

  return lines
    .map((line, at) => {
      const next = lines[at + 1];
      const goesOn = line.length >= edge && next && !ITEM.test(next);

      return line + (goesOn ? ' ' : '\n');
    })
    .join('');
};

/**
 * The file's paragraphs: a Word document's lines, a sheet's rows, a PDF's lines unwrapped. One
 * endless paragraph comes in pieces, so an article holds as many as fit.
 */
const paragraphsOf = (name: string, text: string) =>
  (/\.pdf$/i.test(name) ? unwrapped(text) : text)
    .replaceAll('\0', '')
    .split('\n')
    .flatMap((paragraph) => paragraph.trim().match(/.{1,10000}/gu) ?? []);

const asHtml = (paragraph: string) => {
  const text = paragraph.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

  return `<p>${text}</p>`;
};

/** The text of a file as an article: its title, and its body as HTML, as much as one holds. */
export const articleOf = (name: string, text: string) => {
  let content = '';

  for (const paragraph of paragraphsOf(name, text)) {
    const next = asHtml(paragraph);

    if (content.length + next.length > CONTENT_MAX) break;

    content += next;
  }

  return { title: titleOf(name), content };
};

/**
 * The core file `fileId` of the organisation, read as an article: PDF, Word or Excel. Fails
 * with core's own words when it can't be read: a scan, a password, too large.
 */
export const articleFromFile = async (
  orgId: string,
  fileId: string,
): Promise<{ title: string; content: string }> => {
  const { name, text } = await core
    .forOrg(orgId)
    .files.text({ id: fileId })
    .catch((error: unknown) => {
      throw error instanceof DOMException && error.name === 'TimeoutError'
        ? new ORPCError('TIMEOUT', { message: 'The file took too long to read; try again' })
        : error;
    });

  return articleOf(name, text);
};

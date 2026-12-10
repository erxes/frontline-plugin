import { convert } from 'html-to-text';

/** About how long a passage is: a paragraph or a few, never a whole price list. */
const PASSAGE_LENGTH = 1200;

/** An article's text as paragraphs, from the Editor's HTML. */
const paragraphsOf = (html: string) =>
  convert(html, {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'img', format: 'skip' },
      ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
        selector,
        options: { uppercase: false },
      })),
    ],
  })
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

/** A paragraph longer than a passage, cut at its lines, then its spaces, else where it must be. */
const cut = (paragraph: string): string[] => {
  if (paragraph.length <= PASSAGE_LENGTH) return [paragraph];

  const head = paragraph.slice(0, PASSAGE_LENGTH);
  const at = [head.lastIndexOf('\n'), head.lastIndexOf(' ')].find((index) => index > 0);
  const end = at ?? PASSAGE_LENGTH;

  return [head.slice(0, end).trim(), ...cut(paragraph.slice(end).trim())].filter(Boolean);
};

/** An article's text in passages of neighbouring paragraphs. */
const passagesIn = (html: string) => {
  const passages: string[] = [];

  for (const part of paragraphsOf(html).flatMap(cut)) {
    const last = passages.at(-1);

    if (last !== undefined && last.length + part.length < PASSAGE_LENGTH)
      passages[passages.length - 1] = `${last}\n\n${part}`;
    else passages.push(part);
  }

  return passages;
};

/**
 * The passages of `articles`, best first, that hold the most of `words`: more of them in the
 * passage or its article's title, then more in the passage itself, then the articles' own order.
 * A passage that holds none counts only where it opens an article that does in its title.
 */
export const bestPassages = <T extends { title: string; content: string }>(
  articles: T[],
  words: string[],
) =>
  articles
    .flatMap((article, articleAt) =>
      passagesIn(article.content).map((text, at) => {
        const inText = words.filter((word) => text.toLowerCase().includes(word));

        const held = words.filter(
          (word) => inText.includes(word) || article.title.toLowerCase().includes(word),
        );

        return { article, text, articleAt, at, inText: inText.length, held: held.length };
      }),
    )
    .filter((passage) => passage.inText > 0 || (passage.held > 0 && passage.at === 0))
    .toSorted(
      (a, b) => b.held - a.held || b.inText - a.inText || a.articleAt - b.articleAt || a.at - b.at,
    );

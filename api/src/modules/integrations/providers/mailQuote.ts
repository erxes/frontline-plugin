/** A line of an email's quoted history: `>` marks, one per level, before the text. */
const QUOTED = /^\s*>/;

/** The line Outlook puts before the mail it answers, which it quotes without `>` marks. */
const ORIGINAL = /^\s*-{2,}\s*Original Message\s*-{2,}\s*$/i;

/**
 * Where a plain-text email's quoted history starts: Outlook's "Original Message" line, or its last
 * lines that are all `>` lines or blank, with the "On … wrote:" line before them. -1 when there is
 * none, or when the whole text is quoted, so a forward still shows.
 */
export const quoteStart = (lines: string[]) => {
  const said = (end: number) => (lines.slice(0, end).some((line) => line.trim()) ? end : -1);
  const original = lines.findIndex((line) => ORIGINAL.test(line));

  if (original !== -1) return said(original);

  let start = -1;
  let index = lines.length - 1;

  for (; index >= 0; index -= 1) {
    const line = lines[index] ?? '';

    if (QUOTED.test(line)) start = index;
    else if (line.trim()) break;
  }

  if (start === -1) return -1;

  // The attribution, which ends with a colon in every language's mail client.
  if ((lines[index] ?? '').trim().endsWith(':')) {
    start = index;

    // Gmail wraps a long one, leaving "wrote:" alone below the date and the address.
    if (!/[\d@]/.test(lines[index] ?? '') && /@/.test(lines[index - 1] ?? '')) start = index - 1;
  }

  return said(start);
};

/** What the sender wrote in a plain-text email, without the history it quotes. */
export const withoutQuote = (text: string) => {
  const lines = text.split('\n');
  const start = quoteStart(lines);

  return (start === -1 ? text : lines.slice(0, start).join('\n')).trim();
};

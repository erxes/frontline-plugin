const MARK = '```';

/** Room a part keeps for the code fence it opens again and closes. */
const FENCE_ROOM = 40;

/** A code fence, with the language named after an opening one. */
const FENCE = /```(?:([\w+#.-]{0,20})(?:\n|$))?/g;

/** An opening fence with nothing after it yet, at the end of a part. */
const BARE_FENCE = /\s*```[\w+#.-]{0,20}\s*$/;

/** The language of the code block still open at the end of `text`, or null outside one. */
const openFence = (text: string) => {
  let open: string | null = null;

  for (const [, language = ''] of text.matchAll(FENCE)) open = open === null ? language : null;

  return open;
};

/**
 * Where to end a part inside `head`, the most text it can hold: after its last paragraph, line or
 * word that fills over half of it, else its last space, else its end. A code block that would only
 * just open there moves to the next part. `before` is what the part starts with.
 */
const cutOf = (before: string, head: string) => {
  const mark = ['\n\n', '\n', ' ']
    .map((separator) => head.lastIndexOf(separator) + separator.length)
    .find((end) => end > head.length / 2);

  const cut = mark ?? (head.search(/\s\S*$/) + 1 || head.length);
  const bare = head.slice(0, cut).search(BARE_FENCE);

  return bare > 0 && openFence(before + head.slice(0, cut)) !== null ? bare : cut;
};

/**
 * `text` in parts of at most `limit` Unicode characters, for a provider that takes no more in one
 * message. It cuts between paragraphs, lines or words where it can. A code block cut in two is
 * closed at the end of one part and opened again, with its language, in the next.
 */
export const splitText = (text: string, limit: number) => {
  const room = text.includes(MARK) ? limit - FENCE_ROOM : limit;
  const parts: string[] = [];
  let rest = text.trim();
  let before = '';

  while (rest) {
    const chars = Array.from(rest);

    const piece =
      chars.length > room ? rest.slice(0, cutOf(before, chars.slice(0, room).join(''))) : rest;

    const part = before + piece.trimEnd();
    const open = openFence(part);

    if (piece.trim()) parts.push(open === null ? part : `${part}\n${MARK}`);

    before = open === null ? '' : `${MARK}${open}\n`;
    // Only blank lines go: code needs the indentation of the next part's first line.
    rest = rest
      .slice(piece.length)
      .replace(/^\s*\n/, '')
      .trimEnd();
  }

  return parts;
};

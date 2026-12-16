// Web links in plain text, with no imports, so the widget's form loads only this.

/** Render only web links. Preview rows use the label without nesting links in a button. */
export const webLink = (url: string) => /^https?:\/\//i.test(url) && URL.canParse(url);

// Stop a label at the next bracket. Consume a bare URL once, including paired brackets.
const LINKS =
  /\[([^[\]\n]+)\]\(((?:[^\s()]|\([^\s()]*\))*)\)|https?:\/\/(?:[^\s<>()[\]]|\([^\s()]*\)|\[[^\s[\]]*\])*/gi;

const bareUrl = (part: string) => {
  let end = part.length;

  while (/[.,:;!?'"]/.test(part.charAt(end - 1))) end--;

  return part.slice(0, end);
};

export const botText = <T>(text: string, link: (url: string, label: string, key: string) => T) => {
  const parts: (string | T)[] = [];
  let start = 0;

  for (const match of text.matchAll(LINKS)) {
    const [part, label, destination] = match;
    const url = destination ?? bareUrl(part);
    const length = destination === undefined ? url.length : part.length;
    parts.push(text.slice(start, match.index));
    parts.push(
      webLink(url) ? link(url, label ?? url, `${url}:${parts.length}`) : part.slice(0, length),
    );
    start = match.index + length;
  }

  parts.push(text.slice(start));

  return parts;
};

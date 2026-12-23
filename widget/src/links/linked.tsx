import { botText } from '@frontline/api/messenger/links';

/** Text with its web links, `[label](url)` or bare, drawn as links that open a new tab. */
export const linked = (content: string) =>
  botText(content, (url, label, key) => (
    <a key={key} href={url} target="_blank" rel="noreferrer">
      {label}
    </a>
  ));

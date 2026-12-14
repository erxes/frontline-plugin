/** A ticket's description as text: the words of erxes-ui's editor blocks, or the text a visitor sent. */
export const descriptionText = (description: string) => {
  const words = (node: unknown): string[] => {
    if (Array.isArray(node)) return node.flatMap(words);

    if (typeof node !== 'object' || node === null) return [];

    const text = 'text' in node && typeof node.text === 'string' ? [node.text] : [];
    const content = 'content' in node ? words(node.content) : [];
    const children = 'children' in node ? words(node.children) : [];

    return [[...text, ...content].join(''), ...children].filter(Boolean);
  };

  try {
    const blocks: unknown = JSON.parse(description);

    return Array.isArray(blocks) ? words(blocks).join('\n') : description;
  } catch {
    return description;
  }
};

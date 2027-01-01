import type { EmailTemplate } from '@erxes/core-contract';

type EmailNode = EmailTemplate['content'];

/** The parts of core's email document that read as one HTML element. */
const TAGS = new Map([
  ['paragraph', 'p'],
  ['footer', 'p'],
  ['blockquote', 'blockquote'],
  ['bulletList', 'ul'],
  ['orderedList', 'ol'],
  ['listItem', 'li'],
  ['horizontalRule', 'hr'],
  ['hardBreak', 'br'],
  ['table', 'table'],
  ['tableRow', 'tr'],
  ['tableCell', 'td'],
  ['tableHeader', 'th'],
]);

const MARKS = new Map([
  ['bold', 'strong'],
  ['italic', 'em'],
  ['underline', 'u'],
  ['strike', 's'],
  ['code', 'code'],
]);

const PICTURES = new Set(['image', 'inlineImage']);

const element = (tag: string, children: (Node | string)[], href?: string) => {
  const made = document.createElement(tag);
  made.append(...children);

  if (href) made.setAttribute('href', href);

  return made;
};

/** An attribute's text, or '' when it is missing. */
const textOf = (value: unknown) => (typeof value === 'string' ? value : '');

/** A broadcast fills its fields per recipient. A mail can't, so it shows the fallback, or the field's name to replace. */
const field = (name: string, fallback = '') => fallback || `[${name}]`;

/** The text inside its formatting and link. */
const marked = (written: string, { marks = [] }: EmailNode) =>
  marks.reduce<Node | string>((inner, { type, attrs }) => {
    if (type === 'link' && attrs?.isUrlVariable !== true && textOf(attrs?.href))
      return element('a', [inner], textOf(attrs?.href));

    const tag = MARKS.get(type);

    return tag ? element(tag, [inner]) : inner;
  }, written);

/** A button, as a link on its own line. */
const button = ({ attrs }: EmailNode) => {
  const label = attrs?.isTextVariable === true ? field(textOf(attrs.text)) : textOf(attrs?.text);
  const href = attrs?.isUrlVariable === true ? '' : textOf(attrs?.url);

  return element('p', [href ? element('a', [label || href], href) : label]);
};

/** A link's card, as its title linked and its description under it. */
const linkCard = ({ attrs }: EmailNode) => {
  const href = textOf(attrs?.link);
  const title = textOf(attrs?.title) || href;
  const description = textOf(attrs?.description);

  return [
    element('p', [href ? element('a', [title], href) : title]),
    ...(description ? [element('p', [description])] : []),
  ];
};

const nodesOf = (node: EmailNode): (Node | string)[] => {
  const { type, attrs } = node;

  if (type === 'text') return [marked(node.text ?? '', node)];

  if (type === 'variable')
    return [
      marked(field(textOf(attrs?.label) || textOf(attrs?.id), textOf(attrs?.fallback)), node),
    ];

  if (type === 'button') return [button(node)];

  if (type === 'linkCard') return linkCard(node);

  const children = (node.content ?? []).flatMap(nodesOf);

  if (type === 'heading') return [element(`h${Math.min(Number(attrs?.level ?? 1), 3)}`, children)];

  const tag = TAGS.get(type);

  // What only lays the email out, such as columns and sections, gives way to what it holds.
  return tag ? [element(tag, children)] : children;
};

const endsInLink = ({ lastChild }: Node): boolean =>
  lastChild !== null && (lastChild instanceof HTMLAnchorElement || endsInLink(lastChild));

/**
 * One of core's email templates as HTML the mail editor reads: its text, formatting, links, lists
 * and tables. A member's mail holds no pictures and no layout, so those are left out.
 */
export const emailTemplateHtml = (content: EmailNode) => {
  const made = element('div', nodesOf(content));

  // The caret lands at the end. In a link it would open the link's toolbar over the text. The editor
  // drops an empty last paragraph, but keeps one that holds a line break.
  if (endsInLink(made)) made.append(element('p', [document.createElement('br')]));

  return made.innerHTML;
};

/** Whether the template shows a picture, which its mail won't. */
export const hasPictures = (node: EmailNode): boolean =>
  PICTURES.has(node.type) || (node.content ?? []).some(hasPictures);

import type { MessageBlock, ReplyButton } from '#/db/blocks.ts';
import type { ProviderName } from '../provider.ts';

/** The most characters Meta shows in a card's title or subtitle. */
export const CARD_TEXT = 80;

/** The most characters Meta takes in a button template's text. */
export const BUTTON_TEXT = 640;

/** The most characters Meta shows on a button or a quick reply. */
export const BUTTON_TITLE = 20;

/** The most characters Meta takes in a text message. */
const MESSAGE_TEXT = 2000;

/**
 * One message that shows blocks on Messenger or Instagram, in Meta's own form, and the text with
 * their links it goes as when Meta refuses that form.
 */
export interface BlockMessage {
  message: Record<string, unknown>;
  fallback: string;
}

type Product = Extract<MessageBlock, { kind: 'product' }>;

type Card = Extract<MessageBlock, { kind: 'card' }>;

/** `text` cut to `max` characters, ending in an ellipsis when it was longer. */
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** A fallback as Meta takes it: within a text message's length. */
export const plainText = (text: string) => clip(text, MESSAGE_TEXT);

/**
 * `text` with `lines` under it, within `max` characters. The text is cut first, so the lines,
 * such as a number Instagram can't show as a button, stay whole.
 */
const withLines = (text: string, lines: string[], max: number) => {
  const tail = lines.join('\n');

  if (!tail) return clip(text, max);

  const room = max - tail.length - 1;

  return text && room > 1 ? `${clip(text, room)}\n${tail}` : clip(tail, max);
};

const template = (payload: Record<string, unknown>) => ({
  attachment: { type: 'template', payload },
});

const urlButton = (url: string, title: string) => ({ type: 'web_url', url, title });

/**
 * A button as Meta takes it. Instagram has no call button, so there a number goes in the text
 * (`buttonLine`) instead.
 */
const metaButton = (provider: ProviderName, button: ReplyButton): Record<string, string>[] => {
  const title = clip(button.title, BUTTON_TITLE);

  switch (button.type) {
    case 'reply':
      return [{ type: 'postback', title, payload: button.payload }];
    case 'link':
      return [urlButton(button.url, title)];
    case 'call':
      return provider === 'instagram'
        ? []
        : [{ type: 'phone_number', title, payload: button.phone }];
  }
};

/** A button as a line of text, for a provider or a fallback with no buttons. */
const buttonLine = (button: ReplyButton) => {
  switch (button.type) {
    case 'reply':
      return `• ${button.title}`;
    case 'link':
      return `${button.title}: ${button.url}`;
    case 'call':
      return `${button.title}: ${button.phone}`;
  }
};

/** The lines Instagram shows for the call buttons it can't show. */
const callLines = (provider: ProviderName, buttons: ReplyButton[]) =>
  provider === 'instagram'
    ? buttons.filter((button) => button.type === 'call').map(buttonLine)
    : [];

/** A product's line of text: its title and price. */
const productLine = (product: Product) =>
  [product.title, product.price].filter(Boolean).join(' · ');

/**
 * The products as one generic template, a carousel of a card each. A card shows the price and
 * text under the title, the picture, and opens the product's page, which its View button
 * names. Core sends 10 blocks at most, as many cards as a carousel takes.
 */
const productCarousel = (products: Product[]): BlockMessage => ({
  message: template({
    template_type: 'generic',
    elements: products.map((product) => {
      const subtitle = [product.price, product.text].filter(Boolean).join(' · ');

      return {
        title: clip(product.title, CARD_TEXT),
        ...(subtitle && { subtitle: clip(subtitle, CARD_TEXT) }),
        ...(product.imageUrl && { image_url: product.imageUrl }),
        ...(product.url && {
          default_action: { type: 'web_url', url: product.url },
          buttons: [urlButton(product.url, 'View')],
        }),
      };
    }),
  }),
  fallback: products
    .map((product) => [productLine(product), product.url].filter(Boolean).join('\n'))
    .join('\n\n'),
});

/** A card's text: its title, text, picture, link and its buttons as lines. */
const cardText = (card: Card) =>
  [card.title, card.text, card.imageUrl, card.url, ...card.buttons.map(buttonLine)]
    .filter(Boolean)
    .join('\n');

/**
 * The cards as one generic template, a carousel: each with its picture, title, text and up to
 * three buttons, and opening its `url` when tapped. On Instagram a call button's number goes
 * under the text, as Instagram has no call button.
 */
const cardCarousel = (provider: ProviderName, cards: Card[]): BlockMessage => ({
  message: template({
    template_type: 'generic',
    elements: cards.map((card) => {
      const subtitle = withLines(card.text ?? '', callLines(provider, card.buttons), CARD_TEXT);

      const buttons = card.buttons.flatMap((button) => metaButton(provider, button));

      return {
        title: clip(card.title, CARD_TEXT),
        ...(subtitle && { subtitle }),
        ...(card.imageUrl && { image_url: card.imageUrl }),
        ...(card.url && { default_action: { type: 'web_url', url: card.url } }),
        ...(buttons.length && { buttons }),
      };
    }),
  }),
  fallback: cards.map(cardText).join('\n\n'),
});

/** A button template: the text, and one button that opens `url`. */
const button = (text: string, url: string, title: string): BlockMessage => ({
  message: template({
    template_type: 'button',
    text: clip(text, BUTTON_TEXT),
    buttons: [urlButton(url, title)],
  }),
  fallback: `${text}\n${url}`,
});

/**
 * The messages that show the blocks on Messenger and Instagram, in the blocks' order. A picture
 * goes as an image; the products go together as one carousel, where the first one was, and so do
 * the cards; a link or a payment page goes as a button that opens it. The buttons under the text
 * go with the text (`textMessage`), and the quick replies with the last message
 * (`withQuickReplies`).
 */
export const blockMessages = (blocks: MessageBlock[], provider: ProviderName = 'facebook') => {
  const products = blocks.filter((block) => block.kind === 'product');
  const cards = blocks.filter((block) => block.kind === 'card');

  return blocks.flatMap((block): BlockMessage[] => {
    switch (block.kind) {
      case 'image':
        return [
          {
            message: { attachment: { type: 'image', payload: { url: block.url } } },
            fallback: block.alt ? `${block.alt}\n${block.url}` : block.url,
          },
        ];
      case 'product':
        return block === products[0] ? [productCarousel(products)] : [];
      case 'card':
        return block === cards[0] ? [cardCarousel(provider, cards)] : [];
      case 'link':
        return [button(block.title, block.url, 'Open')];
      case 'payment':
        return [
          button(block.amount ? `${block.title} · ${block.amount}` : block.title, block.url, 'Pay'),
        ];
      case 'buttons':
      case 'quick_replies':
      case 'form':
      case 'forwarded':
        return [];
    }
  });
};

/**
 * The text's message: a button template with the `buttons` block's buttons under the text, or
 * the text alone. On Instagram a call button's number goes in the text. Only the template falls
 * back, to the text with each button as a line.
 */
export const textMessage = (
  text: string,
  blocks: MessageBlock[],
  provider: ProviderName = 'facebook',
): { message: Record<string, unknown>; fallback?: string } | null => {
  if (!text) return null;

  const buttons = blocks.flatMap((block) => (block.kind === 'buttons' ? block.buttons : []));
  const shown = buttons.flatMap((each) => metaButton(provider, each));
  const withCalls = [text, ...callLines(provider, buttons)].join('\n');
  const fallback = [text, ...buttons.map(buttonLine)].join('\n');

  // Plain text has nothing plainer to fall back to.
  if (!shown.length) return { message: { text: withCalls } };

  return {
    message: template({
      template_type: 'button',
      text: withLines(text, callLines(provider, buttons), BUTTON_TEXT),
      buttons: shown,
    }),
    fallback,
  };
};

/**
 * Meta's `quick_replies` for the `quick_replies` block: choices shown above the keyboard with the
 * last message, each sending its payload back when tapped.
 */
export const quickReplies = (blocks: MessageBlock[]) => {
  const replies = blocks.flatMap((block) => (block.kind === 'quick_replies' ? block.replies : []));

  return replies.length
    ? {
        quick_replies: replies.map((reply) => ({
          content_type: 'text',
          title: clip(reply.title, BUTTON_TITLE),
          payload: reply.payload,
        })),
        lines: replies.map((reply) => `• ${reply.title}`),
      }
    : null;
};

/**
 * What the blocks say as text, for a provider with no form for them: each one's fallback, then
 * the buttons and the quick replies as lines.
 */
export const blockText = (blocks: MessageBlock[]) =>
  [
    ...blockMessages(blocks).map((block) => block.fallback),
    ...blocks.flatMap((block) =>
      block.kind === 'buttons' ? [block.buttons.map(buttonLine).join('\n')] : [],
    ),
    ...(quickReplies(blocks)?.lines.length ? [quickReplies(blocks)?.lines.join('\n')] : []),
  ].filter(Boolean);

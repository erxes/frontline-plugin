import {
  type APIEmbed,
  ButtonStyle,
  ComponentType,
  type RESTPostAPIChannelMessageJSONBody,
} from 'discord-api-types/v10';
import type { MessageBlock, ReplyButton } from '#/db/blocks.ts';
import { buttonLine } from './metaBlocks.ts';

type LinkButton = Extract<ReplyButton, { type: 'link' }>;

/** The most characters on a Discord button, the most buttons in a row and rows on a message. */
const LABEL = 80;
const IN_ROW = 5;
const ROWS = 5;

/** A picture, product or card as Discord's embed. */
const embedsOf = (block: MessageBlock): APIEmbed[] => {
  switch (block.kind) {
    case 'image':
      return [{ image: { url: block.url }, ...(block.alt && { description: block.alt }) }];
    case 'product':
    case 'card': {
      const price = block.kind === 'product' ? block.price : null;
      const description = [price, block.text].filter(Boolean).join(' · ');

      return [
        {
          title: block.title,
          ...(description && { description }),
          ...(block.url && { url: block.url }),
          ...(block.imageUrl && { image: { url: block.imageUrl } }),
        },
      ];
    }

    default:
      return [];
  }
};

/** The buttons a block shows; a link or a payment page is one that opens it. */
const buttonsOf = (block: MessageBlock): ReplyButton[] => {
  switch (block.kind) {
    case 'card':
    case 'buttons':
      return block.buttons;
    case 'link':
      return [{ type: 'link', title: block.title, url: block.url }];
    case 'payment':
      return [
        {
          type: 'link',
          title: [block.title, block.amount].filter(Boolean).join(' · '),
          url: block.url,
        },
      ];
    default:
      return [];
  }
};

const isLink = (button: ReplyButton): button is LinkButton => button.type === 'link';

/**
 * A message as Discord takes it: the text, its pictures, products and cards as embeds, and its
 * links as buttons in rows. Discord sends back no other button without an interactions endpoint,
 * so those, the quick replies and any links past the last row go as lines under the text.
 */
export const discordMessage = ({ text, blocks }: { text: string; blocks: MessageBlock[] }) => {
  const embeds = blocks.flatMap(embedsOf);
  const buttons = blocks.flatMap(buttonsOf);
  const links = buttons.filter(isLink);
  const shown = links.slice(0, IN_ROW * ROWS);

  const lines = [
    ...buttons.filter((button) => !isLink(button)).map(buttonLine),
    ...links.slice(shown.length).map(buttonLine),
    ...blocks.flatMap((block) =>
      block.kind === 'quick_replies' ? block.replies.map(({ title }) => `• ${title}`) : [],
    ),
  ].join('\n');

  const rows = Array.from({ length: Math.ceil(shown.length / IN_ROW) }, (_, row) =>
    shown.slice(row * IN_ROW, (row + 1) * IN_ROW),
  );

  return {
    content: [text, lines].filter(Boolean).join('\n\n'),
    ...(embeds.length && { embeds }),
    ...(rows.length && {
      components: rows.map((row) => ({
        type: ComponentType.ActionRow,
        components: row.map(({ title, url }) => ({
          type: ComponentType.Button,
          style: ButtonStyle.Link,
          label: title.slice(0, LABEL),
          url,
        })),
      })),
    }),
  } satisfies RESTPostAPIChannelMessageJSONBody;
};

import type { PluginManifest } from '@erxes/core-contract';

type ActionField = NonNullable<PluginManifest['actions']>[number]['fields'][number];

const MESSAGE: ActionField[] = [
  { key: 'message', label: 'Message', type: 'longtext', required: true },
];

export const PRIVATE_REPLY: ActionField[] = [
  ...MESSAGE,
  {
    key: 'commentId',
    label: 'Comment ID',
    type: 'text',
    required: false,
    placeholder: "The trigger's comment",
  },
];

export const DEFAULT_COMMENT = 'мэдээлэл авъя';

export const COMMENT_TO_DM: ActionField[] = [
  {
    key: 'phrase',
    label: 'Comment to match',
    type: 'text',
    required: false,
    placeholder: DEFAULT_COMMENT,
    description: `Defaults to "${DEFAULT_COMMENT}". Matches the whole comment, ignoring case and punctuation.`,
  },
  { key: 'message', label: 'Private message', type: 'longtext', required: true },
  {
    key: 'acknowledgment',
    label: 'Public acknowledgment',
    type: 'longtext',
    required: false,
    description:
      'Leave blank to stay private. Posted under the comment only after Meta accepts the private message.',
  },
];

export const GET_POST: ActionField[] = [
  {
    key: 'postId',
    label: 'Post ID',
    type: 'text',
    required: false,
    placeholder: "The trigger's post",
  },
];

/** What a Discord message can show besides its text: embeds and link buttons. */
const DISCORD_REPLY: ActionField[] = [
  {
    key: 'message',
    label: 'Message',
    type: 'longtext',
    required: false,
    description: 'Can be left empty when the message is a picture or cards',
  },
  {
    key: 'imageUrl',
    label: 'Picture link',
    type: 'text',
    required: false,
    description: 'A public link to a picture',
  },
  {
    key: 'buttons',
    label: 'Link buttons',
    type: 'key_values',
    required: false,
    description: 'Up to 3 under the message. Button text → the web address it opens',
  },
  {
    key: 'cards',
    label: 'Embeds',
    type: 'json',
    required: false,
    description:
      'Up to 10: [{ "title", "text", "imageUrl", "url", "buttons": { "Text": "link" } }]',
  },
];

/** Where the step posts, then what. */
export const POST_FIELDS: ActionField[] = [
  {
    key: 'integrationId',
    label: 'Bot',
    type: 'plugin_record',
    recordType: 'discord_bot',
    required: true,
  },
  {
    key: 'channelId',
    label: 'Channel ID',
    type: 'text',
    required: false,
    description: 'In Discord, right-click the channel or thread and pick Copy Channel ID',
  },
  {
    key: 'userId',
    label: 'User ID',
    type: 'text',
    required: false,
    description: 'Instead of a channel, the person the bot messages directly',
  },
  ...DISCORD_REPLY,
];

/**
 * What a Messenger or Instagram reply can show besides its text (`actions.ts` reads them): a
 * picture, buttons under the text, a carousel of cards and quick replies. A button's value is
 * what tapping it does: a web address opens it, `tel:` and a number calls it, anything else
 * comes back as the trigger's button payload.
 */
const META_REPLY: ActionField[] = [
  {
    key: 'message',
    label: 'Message',
    type: 'longtext',
    required: false,
    description: 'Can be left empty when the reply is a picture or cards',
  },
  {
    key: 'imageUrl',
    label: 'Picture link',
    type: 'text',
    required: false,
    description: 'A public link to a picture, sent before the cards',
  },
  {
    key: 'buttons',
    label: 'Buttons under the message',
    type: 'key_values',
    required: false,
    description:
      'Up to 3. Button text → a web address, tel:+976..., or a payload the next automation answers',
  },
  {
    key: 'cards',
    label: 'Cards',
    type: 'json',
    required: false,
    description:
      'Up to 10, shown as a carousel: [{ "title", "text", "imageUrl", "url", "buttons": { "Text": "payload, link or tel:" } }]',
  },
  {
    key: 'quickReplies',
    label: 'Quick replies',
    type: 'key_values',
    required: false,
    description: 'Up to 13 choices above the keyboard. Text → payload the next automation answers',
  },
];

const BY_KIND = new Map([
  ['facebook', META_REPLY],
  ['instagram', META_REPLY],
  ['discord', DISCORD_REPLY],
]);

/** The fields of the step that replies through a provider's `kind`. */
export const sendFields = (kind: string) => BY_KIND.get(kind) ?? MESSAGE;

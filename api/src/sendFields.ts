import type { PluginManifest } from '@erxes/core-contract';

type ActionField = NonNullable<PluginManifest['actions']>[number]['fields'][number];

type OutputField = NonNullable<NonNullable<PluginManifest['actions']>[number]['outputs']>[number];

export const text = (key: string, label: string) => ({ key, label, type: 'text' as const });

export const MESSAGE: ActionField[] = [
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

/** What a private reply gives the steps after it. */
export const PRIVATELY_SENT: OutputField[] = [
  { key: 'sent', label: 'Sent', type: 'boolean' },
  { key: 'alreadySent', label: 'Already sent', type: 'boolean' },
  text('code', 'Why it was not sent'),
  { key: 'metaCode', label: 'Meta error code', type: 'number' },
  text('error', 'Error'),
  text('metaMessageId', 'Meta message ID'),
  text('recipientId', 'Recipient ID'),
  text('conversationId', 'Conversation ID'),
  text('messageId', 'Sent message ID'),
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

/** The post a step read, for the steps after it. */
export const POST: OutputField[] = [
  text('id', 'Post ID'),
  text('content', 'Post text'),
  text('permalink', 'Post link'),
  text('imageUrl', 'Picture link'),
  { key: 'imageUrls', label: 'Picture links', type: 'list' },
  { key: 'createdAt', label: 'Posted at', type: 'date' },
];

export const PUBLISH_POST: ActionField[] = [
  {
    key: 'accountId',
    label: 'Facebook page account ID',
    type: 'text',
    required: false,
    description: 'Leave blank when one Facebook page is connected',
  },
  ...MESSAGE,
  {
    key: 'link',
    label: 'Link',
    type: 'text',
    required: false,
    description: 'Previewed under the text. Leave blank when the post has photos.',
  },
  {
    key: 'imageUrls',
    label: 'Photo links',
    type: 'longtext',
    required: false,
    description: 'Up to 10 public links, shown in this order: one per line, or a JSON array',
  },
];

/**
 * What a Messenger or Instagram reply can show besides its text (`actions.ts` reads them): a
 * picture, buttons under the text, a carousel of cards and quick replies. A button's value is
 * what tapping it does: a web address opens it, `tel:` and a number calls it, anything else
 * comes back as the trigger's button payload.
 */
export const META_REPLY: ActionField[] = [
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

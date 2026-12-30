import type { PluginManifest } from '@erxes/core-contract';
import { MAIL_DRAFT_ACTION } from '#/core.ts';

type Action = NonNullable<PluginManifest['actions']>[number];

/** The "Draft Email Reply" step, as `draftMail` reads and answers it. */
export const MAIL_DRAFT: Action = {
  ...MAIL_DRAFT_ACTION,
  subject: 'customer',
  fields: [
    { key: 'content', label: 'Message', type: 'longtext', required: true },
    {
      key: 'subject',
      label: 'Subject',
      type: 'text',
      required: false,
      placeholder: "Re: the email's subject",
    },
    {
      key: 'shouldResolve',
      label: 'Resolve the conversation once a teammate sends it',
      type: 'boolean',
      required: false,
    },
  ],
  outputs: [
    { key: 'draftId', label: 'Draft ID', type: 'text' },
    { key: 'subject', label: 'Subject', type: 'text' },
    { key: 'conversationId', label: 'Conversation ID', type: 'text' },
  ],
};

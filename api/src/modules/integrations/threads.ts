/** How the external id of a Meta comment thread starts: `comment:<post id>:<author id>`. */
export const COMMENT_THREAD = 'comment:';

/**
 * The threads of an integration kind the inbox lists as a kind of their own: a Facebook page's
 * post comments apart from its Messenger chats. A plain list, so the inbox's queries read it
 * without importing the adapters.
 */
export const THREAD_KINDS = [
  { integrationKind: 'facebook', kind: 'facebook-post', prefix: COMMENT_THREAD },
] as const;

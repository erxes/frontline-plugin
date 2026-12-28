import { editorText } from 'erxes-ui';
import { z } from 'zod';
import { DraftAttachment, draftsOf, useDraft, useDraftIds } from '~/shared/drafts.ts';
import { escapeHtml } from './MailFields.tsx';
import type { Message } from './queries.ts';

export type EmailComposeMode = 'reply' | 'forward';

/** Whether an editor's HTML holds no text. BlockNote writes U+FFFC in an empty paragraph. */
export const isBlank = (html: string) => !editorText(html).replaceAll('\uFFFC', '').trim();

const MailDraft = z.object({
  to: z.array(z.string()),
  cc: z.array(z.string()),
  bcc: z.array(z.string()),
  subject: z.string(),
  html: z.string(),
  attachments: z.array(DraftAttachment),
});

/** The new mail being written, kept until it is sent or discarded. */
const newMails = draftsOf('mail-v2', MailDraft.extend({ integrationId: z.string() }));

export const useNewMail = () => {
  const draft = useDraft(newMails, 'new', {
    integrationId: '',
    to: [],
    cc: [],
    bcc: [],
    subject: '',
    html: '',
    attachments: [],
  });

  const { to, cc, bcc, subject, html, attachments } = draft.value;

  return {
    ...draft,
    /** Whether the member wrote anything a new mail doesn't start with. */
    written:
      [to, cc, bcc, attachments].some((list) => list.length > 0) ||
      Boolean(subject.trim()) ||
      !isBlank(html),
  };
};

const MailReply = MailDraft.extend({
  /** Whether the member changed who it goes to, which else follows the customer's address. */
  toEdited: z.boolean(),
});

type MailReply = z.infer<typeof MailReply>;

/** The replies and forwards being written, by conversation, message and mode. */
const mailReplies = draftsOf('mail-reply', MailReply);

const prefixSubject = (subject: string | null, prefix: 'Re:' | 'Fwd:') => {
  const clean = (subject ?? '').trim();

  if (!clean) return prefix === 'Fwd:' ? 'Fwd:' : '';

  return clean.toLowerCase().startsWith(prefix.toLowerCase()) ? clean : `${prefix} ${clean}`;
};

const forwardQuoteHtml = (message: Message) => {
  const lines = [
    '---------- Forwarded message ---------',
    message.mailFrom ? `From: ${message.mailFrom}` : '',
    message.mailSubject ? `Subject: ${message.mailSubject}` : '',
    message.mailTo.length > 0 ? `To: ${message.mailTo.join(', ')}` : '',
  ].filter(Boolean);

  const header = lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('');

  const body =
    message.html ??
    message.content
      .split('\n')
      .map((line) => `<p>${escapeHtml(line)}</p>`)
      .join('');

  return `<p></p>${header}<p></p>${body}`;
};

/** Whom a reply answers: the mail's sender, or for the team's own mail the people it went to. */
const answered = (message: Message, customerEmail?: string) => {
  if (message.customerId && message.mailFrom) return [message.mailFrom];

  if (!message.customerId && message.mailTo.length > 0) return message.mailTo;

  return customerEmail ? [customerEmail] : [];
};

/** What the card starts with before the member writes in it. */
const startOf = (mode: EmailComposeMode, message: Message, customerEmail?: string): MailReply =>
  mode === 'forward'
    ? {
        to: [],
        cc: [],
        bcc: [],
        subject: prefixSubject(message.mailSubject, 'Fwd:'),
        html: forwardQuoteHtml(message),
        attachments: message.attachments,
        toEdited: false,
      }
    : {
        to: answered(message, customerEmail),
        cc: message.mailCc,
        bcc: [],
        subject: prefixSubject(message.mailSubject, 'Re:'),
        html: '',
        attachments: [],
        toEdited: false,
      };

/** Whether the member changed what the card starts with; an emptied editor still holds a `<p>`. */
const isWritten = (reply: MailReply, start: MailReply) =>
  JSON.stringify({ ...start, ...reply, html: isBlank(reply.html) ? '' : reply.html }) !==
  JSON.stringify(start);

/**
 * The member's reply to an email, or their forward of it, kept until it is sent or discarded. One
 * put back as it started is no draft.
 */
export const useMailReply = (
  mode: EmailComposeMode,
  message: Message,
  customerEmail: string | undefined,
) => {
  const start = startOf(mode, message, customerEmail);

  const { value, save, clear } = useDraft(
    mailReplies,
    `${message.conversationId}:${message.id}:${mode}`,
    start,
  );

  const edit = (patch: Partial<MailReply>) => {
    if (isWritten({ ...value, ...patch }, start)) save((current) => ({ ...current, ...patch }));
    else clear();
  };

  return {
    // One written in before the customer's address was in still goes to them.
    value: { ...value, to: value.to.length === 0 && !value.toEdited ? start.to : value.to },
    edit,
    // A file lands once it is uploaded, after whatever was written meanwhile.
    attach: (file: MailReply['attachments'][number]) =>
      save((current) => ({ ...current, attachments: [...current.attachments, file] })),
    clear,
  };
};

/** The member's newest unsent reply or forward in the conversation, if any. */
export const useUnsentMail = (conversationId: string) => {
  const [messageId, mode] = useDraftIds(mailReplies, `${conversationId}:`)[0]?.split(':') ?? [];

  return messageId
    ? { messageId, mode: mode === 'forward' ? ('forward' as const) : ('reply' as const) }
    : null;
};

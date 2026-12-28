import { IconLoader2, IconSend } from '@tabler/icons-react';
import { Button, editorText, Separator } from 'erxes-ui';
import { type ReactNode, type Ref, useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { Attachment } from '~/shared/Files.tsx';
import { AttachButton, AttachedFiles, type useComposerFiles } from './ComposerFiles.tsx';
import { ShortcutHint } from './ComposerEditor.tsx';
import { EmailTemplatePicker } from './EmailTemplatePicker.tsx';
import { MailRecipients } from './MailRecipients.tsx';
import { TemplatePicker } from './TemplatePicker.tsx';

/** Escapes plain text for safe insertion into simple HTML paragraphs. */
export const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Converts response-template text into HTML paragraphs for the rich editor. */
export const templateParagraphs = (content: string) =>
  editorText(content)
    .split('\n')
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');

/** One hairline-separated row inside an email header stack (`From`, `To`, `Cc`, `Bcc`, `Subject`). */
const MailHeaderRow = ({
  label,
  htmlFor,
  children,
  end,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
  end?: ReactNode;
}) => (
  <div className="flex items-center gap-2 border-b px-3 py-1 text-sm">
    <label htmlFor={htmlFor} className="w-16 shrink-0 text-xs text-muted-foreground">
      {label}
    </label>
    <div className="flex min-w-0 flex-1 items-center gap-1">{children}</div>
    {end}
  </div>
);

type MailHeaderFieldsProps = {
  from: ReactNode;
  to: string[];
  onTo: (emails: string[]) => void;
  cc: string[];
  onCc: (emails: string[]) => void;
  bcc: string[];
  onBcc: (emails: string[]) => void;
  showCc: boolean;
  onShowCc: () => void;
  showBcc: boolean;
  onShowBcc: () => void;
  subject: string;
  onSubject: (subject: string) => void;
};

/** Shared email header stack: From, To with Cc/Bcc toggles, optional Cc/Bcc rows, and Subject. */
export const MailHeaderFields = (props: MailHeaderFieldsProps) => {
  const { t } = useTranslation('frontline');
  const toId = useId();
  const ccId = useId();
  const bccId = useId();
  const subjectId = useId();

  return (
    <>
      <MailHeaderRow label={t('from', 'From')}>{props.from}</MailHeaderRow>
      <MailHeaderRow
        label={t('to', 'To')}
        htmlFor={toId}
        end={
          (!props.showCc || !props.showBcc) && (
            <span className="flex shrink-0 items-center gap-1">
              {!props.showCc && (
                <Button type="button" variant="ghost" size="xs" onClick={props.onShowCc}>
                  {t('cc', 'Cc')}
                </Button>
              )}
              {!props.showBcc && (
                <Button type="button" variant="ghost" size="xs" onClick={props.onShowBcc}>
                  {t('bcc', 'Bcc')}
                </Button>
              )}
            </span>
          )
        }
      >
        <MailRecipients
          id={toId}
          label={t('to', 'To')}
          value={props.to}
          onChange={props.onTo}
          placeholder={t('choose-recipient', 'A customer or an address')}
        />
      </MailHeaderRow>
      {props.showCc && (
        <MailHeaderRow label={t('cc', 'Cc')} htmlFor={ccId}>
          <MailRecipients
            id={ccId}
            label={t('cc', 'Cc')}
            value={props.cc}
            onChange={props.onCc}
            placeholder={t('choose-recipient', 'A customer or an address')}
          />
        </MailHeaderRow>
      )}
      {props.showBcc && (
        <MailHeaderRow label={t('bcc', 'Bcc')} htmlFor={bccId}>
          <MailRecipients
            id={bccId}
            label={t('bcc', 'Bcc')}
            value={props.bcc}
            onChange={props.onBcc}
            placeholder={t('choose-recipient', 'A customer or an address')}
          />
        </MailHeaderRow>
      )}
      <MailHeaderRow label={t('subject', 'Subject')} htmlFor={subjectId}>
        <input
          id={subjectId}
          type="text"
          value={props.subject}
          onChange={(event) => props.onSubject(event.target.value)}
          placeholder={t('subject', 'Subject')}
          className="min-w-0 flex-1 bg-background py-1 text-sm outline-none"
        />
      </MailHeaderRow>
    </>
  );
};

type FooterProps = {
  channelId?: string;
  files: ReturnType<typeof useComposerFiles>;
  attachments: Attachment[];
  onAttachments: (update: (files: Attachment[]) => Attachment[]) => void;
  onTemplate: (content: string) => void;
  /** Puts one of core's email templates, as HTML, in the mail. Only a new mail offers them. */
  onEmailTemplate?: (html: string) => void;
  busy: boolean;
  disabled: boolean;
  onDiscard: () => void;
  footerRef?: Ref<HTMLDivElement>;
};

/** Shared email composer footer: attached files, templates, paperclip, shortcut hint, Discard and Send. */
export const MailComposeFooter = ({
  channelId,
  files,
  attachments,
  onAttachments,
  onTemplate,
  onEmailTemplate,
  busy,
  disabled,
  onDiscard,
  footerRef,
}: FooterProps) => {
  const { t } = useTranslation('frontline');

  return (
    <>
      <AttachedFiles
        files={files}
        attachments={attachments}
        onRemove={(file) =>
          onAttachments((current) => current.filter((other) => other.url !== file.url))
        }
      />
      <div ref={footerRef} className="flex min-w-0 shrink-0 items-center gap-1 border-t px-3 py-2">
        {channelId && <TemplatePicker channelId={channelId} onPick={onTemplate} />}
        {onEmailTemplate && <EmailTemplatePicker onPick={onEmailTemplate} />}
        <AttachButton files={files} />
        <Separator orientation="vertical" className="mx-1 h-4" />
        <ShortcutHint action={t('shortcut-send', 'to send')} />
        <span className="flex-1" />
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onDiscard}>
          {t('discard', 'Discard')}
        </Button>
        <Button type="submit" size="sm" disabled={disabled}>
          {busy ? (
            <IconLoader2 aria-hidden className="animate-spin motion-reduce:animate-none" />
          ) : (
            <IconSend />
          )}
          {t('send', 'Send')}
        </Button>
      </div>
    </>
  );
};

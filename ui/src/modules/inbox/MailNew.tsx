import { useMutation } from '@tanstack/react-query';
import { Editor, editorText, Select, type TRecordDraftProps } from 'erxes-ui';
import { type SubmitEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { orpc } from '~/orpc.ts';
import { draftsOf, useDraft } from '~/shared/drafts.ts';
import type { Attachment } from '~/shared/Files.tsx';
import { useInboxChange } from './changes.ts';
import { useComposerFiles } from './ComposerFiles.tsx';
import { MailComposeFooter, MailHeaderFields, templateParagraphs } from './MailFields.tsx';
import { useIntegrations } from './queries.ts';
import { useSlashItems } from './slashItems.tsx';
import { useSendShortcut } from './useSendShortcut.ts';

const DraftAttachment = z.object({
  url: z.string(),
  name: z.string(),
  type: z.string().optional(),
  size: z.number().optional(),
});

/** The new mail being written, kept until it is sent or discarded. */
const mailDrafts = draftsOf(
  'mail-v2',
  z.object({
    integrationId: z.string(),
    to: z.array(z.string()),
    cc: z.array(z.string()),
    bcc: z.array(z.string()),
    subject: z.string(),
    html: z.string(),
    attachments: z.array(DraftAttachment),
  }),
);

type MailDraft = {
  integrationId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  html: string;
  attachments: Attachment[];
};

const NO_MAIL: MailDraft = {
  integrationId: '',
  to: [],
  cc: [],
  bcc: [],
  subject: '',
  html: '',
  attachments: [],
};

/** Compact inline mailbox picker rendered in the `From` row of the email composer. */
const MailboxSelect = ({
  value,
  onChange,
  mailboxes,
}: {
  value: string;
  onChange: (id: string) => void;
  mailboxes: { id: string; name: string }[];
}) => {
  const { t } = useTranslation('frontline');

  return (
    <Select value={value} onValueChange={(next) => typeof next === 'string' && onChange(next)}>
      <Select.Trigger variant="flush" aria-label={t('from', 'From')}>
        <Select.Value placeholder={t('choose-mailbox', 'Choose a mailbox')} />
      </Select.Trigger>
      <Select.Content>
        {mailboxes.map((mailbox) => (
          <Select.Item key={mailbox.id} value={mailbox.id}>
            {mailbox.name}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
};

const useNewMailState = (onCreated: (id: string) => void, onCancel: () => void) => {
  const mailboxes = (useIntegrations().data ?? []).filter(
    (integration) => integration.kind === 'mail' && integration.isActive,
  );

  const draft = useDraft(mailDrafts, 'new', NO_MAIL);
  const mailbox = mailboxes.find((item) => item.id === draft.value.integrationId) ?? mailboxes[0];
  const integrationId = mailbox?.id ?? '';
  const [showCc, setShowCc] = useState(() => draft.value.cc.length > 0);
  const [showBcc, setShowBcc] = useState(() => draft.value.bcc.length > 0);
  const [version, setVersion] = useState(0);
  const discarded = useRef(false);
  const { onSuccess } = useInboxChange();

  const files = useComposerFiles(false, (_, file) => {
    if (!discarded.current)
      draft.save((current) => ({ ...current, attachments: [...current.attachments, file] }));
  });

  const compose = useMutation(
    orpc.integrations.mail.compose.mutationOptions({
      onSuccess: ({ conversationId }) => {
        draft.clear();
        onSuccess();
        onCreated(conversationId);
      },
    }),
  );

  const busy = files.uploading || compose.isPending;

  const disabled =
    busy ||
    !integrationId ||
    draft.value.to.length === 0 ||
    !draft.value.subject.trim() ||
    (!editorText(draft.value.html) && draft.value.attachments.length === 0);

  const submit = (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();

    if (disabled) return;

    compose.mutate({
      integrationId,
      to: draft.value.to,
      cc: draft.value.cc,
      bcc: draft.value.bcc,
      subject: draft.value.subject.trim(),
      html: draft.value.html,
      attachments: draft.value.attachments,
    });
  };

  const insertTemplate = (content: string) => {
    draft.save((current) => ({
      ...current,
      html: (editorText(current.html) ? current.html : '') + templateParagraphs(content),
    }));
    setVersion((count) => count + 1);
  };

  const discard = () => {
    discarded.current = true;
    draft.clear();
    onCancel();
  };

  return {
    mailboxes,
    mailbox,
    integrationId,
    draft,
    showCc,
    setShowCc,
    showBcc,
    setShowBcc,
    version,
    files,
    compose,
    busy,
    disabled,
    submit,
    insertTemplate,
    discard,
  };
};

/**
 * A new mail in core's side panel: hairline-separated From/To/Cc/Bcc/Subject header stack over
 * a full-height rich editor with templates, attachments, and Discard/Send. Its conversation takes
 * the draft's place, and the customer's reply joins it.
 */
export const MailNew = ({ onCreated, onCancel }: TRecordDraftProps) => {
  const { t } = useTranslation('frontline');
  const state = useNewMailState(onCreated, onCancel);
  const channelId = state.mailbox?.channelId ?? '';
  const slashItems = useSlashItems({ channelId });
  const shortcut = useSendShortcut({ send: state.submit });

  return (
    <form
      ref={shortcut}
      onSubmit={state.submit}
      {...state.files.cardHandlers}
      className="@container flex min-h-0 flex-1 flex-col"
    >
      <MailHeaderFields
        from={
          <MailboxSelect
            value={state.integrationId}
            onChange={(id) => state.draft.save((current) => ({ ...current, integrationId: id }))}
            mailboxes={state.mailboxes}
          />
        }
        to={state.draft.value.to}
        onTo={(to) => state.draft.save((current) => ({ ...current, to }))}
        cc={state.draft.value.cc}
        onCc={(cc) => state.draft.save((current) => ({ ...current, cc }))}
        bcc={state.draft.value.bcc}
        onBcc={(bcc) => state.draft.save((current) => ({ ...current, bcc }))}
        showCc={state.showCc}
        onShowCc={() => state.setShowCc(true)}
        showBcc={state.showBcc}
        onShowBcc={() => state.setShowBcc(true)}
        subject={state.draft.value.subject}
        onSubject={(subject) => state.draft.save((current) => ({ ...current, subject }))}
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pt-2 text-sm">
        <Editor
          key={state.version}
          variant="default"
          sideMenu={false}
          label={t('message', 'Message')}
          placeholder={t('write-email-placeholder', 'Write your message...')}
          initialContent={state.draft.value.html}
          isHTML
          additionalSlashMenuItems={slashItems}
          onChange={(html) => state.draft.save((current) => ({ ...current, html }))}
          className="h-auto min-h-64 flex-1"
        />
      </div>
      {state.compose.error && (
        <p role="alert" className="px-3 pb-2 text-xs text-destructive-text">
          {state.compose.error.message}
        </p>
      )}
      <MailComposeFooter
        channelId={channelId || undefined}
        files={state.files}
        attachments={state.draft.value.attachments}
        onAttachments={(update) =>
          state.draft.save((current) => ({
            ...current,
            attachments: update(current.attachments),
          }))
        }
        onTemplate={state.insertTemplate}
        busy={state.busy}
        disabled={state.disabled}
        onDiscard={state.discard}
      />
    </form>
  );
};

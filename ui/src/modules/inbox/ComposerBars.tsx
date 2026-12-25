import { IconEyeOff, IconLoader2, IconLock, IconMessage2, IconSend } from '@tabler/icons-react';
import { Button, cn, Separator, Tabs } from 'erxes-ui';
import { useAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import { SendSurvey } from '~/modules/surveys/SurveyMessage.tsx';
import type { Attachment } from '~/shared/Files.tsx';
import { useIsSupport } from '~/shared/support.ts';
import type { Conversation } from './queries.ts';
import { AttachButton, AttachedFiles, type useComposerFiles } from './ComposerFiles.tsx';
import { editorTall, ExpandToggle, focusComposer, ShortcutHint } from './ComposerEditor.tsx';
import { TemplatePicker } from './TemplatePicker.tsx';

export type Mode = 'reply' | 'note' | 'private';

/**
 * The card's top strip: Reply or Internal note as tabs on its rule, and in a note, on the right,
 * who sees it. A conversation that takes notes only, such as a phone call's, offers no Reply, and
 * none does to erxes support.
 */
export const ModeBar = ({
  mode,
  notesOnly,
  mail = false,
  comment = false,
  onChange,
}: {
  mode: Mode;
  notesOnly: boolean;
  mail?: boolean;
  comment?: boolean;
  onChange: (mode: Mode) => void;
}) => {
  const { t } = useTranslation('frontline');
  const support = useIsSupport();
  const note = mode === 'note';

  return (
    <div
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-3 border-b px-2 transition-colors',
        note && 'border-warning/40',
      )}
    >
      <Tabs value={mode} onValueChange={(value: Mode) => onChange(value)}>
        <Tabs.List variant="flush">
          {!notesOnly && (
            <Tabs.Trigger value="reply" size="sm" aria-keyshortcuts="Shift+Tab">
              <IconMessage2 />
              {comment ? t('public-reply', 'Public reply') : t('reply', 'Reply')}
            </Tabs.Trigger>
          )}
          {comment && !notesOnly && (
            <Tabs.Trigger value="private" size="sm">
              <IconSend />
              {t('private-message', 'Private message')}
            </Tabs.Trigger>
          )}
          <Tabs.Trigger value="note" size="sm" aria-keyshortcuts={notesOnly ? undefined : 'Tab'}>
            <IconLock />
            {t('internal-note', 'Internal note')}
          </Tabs.Trigger>
        </Tabs.List>
      </Tabs>
      {note && (
        <span className="ml-auto flex min-w-0 items-center gap-1 text-xs text-warning-text">
          <IconEyeOff aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">
            {support
              ? t('support-note-hint', "erxes support can't reply. Only the team sees notes.")
              : notesOnly && !mail
                ? t(
                    'notes-only-hint',
                    'This conversation takes notes only. Only your team sees them.',
                  )
                : t('note-hint', 'Only your team sees notes.')}
          </span>
        </span>
      )}
    </div>
  );
};

/**
 * Send, or Add note in a note, so a note can't pass for a reply. It turns to a spinner while the
 * message goes or its files upload, and stays off until there is something to send.
 */
const SendButton = ({
  note,
  comment,
  disabled,
  busy,
}: {
  note: boolean;
  comment: boolean;
  disabled: boolean;
  busy: boolean;
}) => {
  const { t } = useTranslation('frontline');
  const Icon = note ? IconLock : IconSend;

  return (
    <Button type="submit" variant={note ? 'outline' : 'default'} disabled={disabled}>
      {busy ? (
        <IconLoader2 aria-hidden className="animate-spin motion-reduce:animate-none" />
      ) : (
        <Icon />
      )}
      {note
        ? t('add-note', 'Add note')
        : comment
          ? t('post-publicly', 'Post publicly')
          : t('send', 'Send')}
    </Button>
  );
};

/**
 * The card's foot: the files attached so far, then one row of tools. Templates, attach and survey
 * on the left with the editor's size after a rule; the send shortcut and Send on the right. A
 * narrow card drops the shortcut first, so the tools and Send stay whole.
 */
export const Toolbar = ({
  conversation,
  comment,
  note,
  disabled,
  busy,
  files,
  attachments,
  onAttachments,
  onTemplate,
}: {
  conversation: Conversation;
  comment: boolean;
  note: boolean;
  disabled: boolean;
  busy: boolean;
  files: ReturnType<typeof useComposerFiles>;
  attachments: Attachment[];
  onAttachments: (update: (files: Attachment[]) => Attachment[]) => void;
  onTemplate: (content: string) => void;
}) => {
  const { t } = useTranslation('frontline');
  const [tall, setTall] = useAtom(editorTall);

  return (
    <>
      <AttachedFiles
        files={files}
        attachments={attachments}
        // The draft parses its files again on each read, so a file is found by its url.
        onRemove={(file) =>
          onAttachments((current) => current.filter((other) => other.url !== file.url))
        }
      />
      <div className="flex min-w-0 items-center gap-0.5 px-2 pt-1 pb-2">
        {!note && <TemplatePicker channelId={conversation.channelId} onPick={onTemplate} />}
        <AttachButton files={files} />
        {!note && !comment && <SendSurvey conversationId={conversation.id} />}
        <Separator orientation="vertical" className="mx-1 h-4" />
        <ExpandToggle
          tall={tall}
          onToggle={() => {
            setTall(!tall);
            focusComposer();
          }}
        />
        <span className="flex-1" />
        <ShortcutHint
          action={note ? t('shortcut-add-note', 'to add') : t('shortcut-send', 'to send')}
        />
        <SendButton note={note} comment={comment} disabled={disabled} busy={busy} />
      </div>
    </>
  );
};

import { IconArrowBackUp, IconX } from '@tabler/icons-react';
import { Button, editorText } from 'erxes-ui';
import { type KeyboardEvent, type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AgentDraftBar } from './AgentDraftBar.tsx';
import { type Conversation, useSendTyping } from './queries.ts';
import { sendingTo, type useSendMessage } from './changes.ts';
import { useComposerFiles } from './ComposerFiles.tsx';
import { type Mode, ModeBar, Toolbar } from './ComposerBars.tsx';
import { type Quote, useDraft } from './composerDraft.ts';
import { cardLook, focusComposer, ReplyEditor } from './ComposerEditor.tsx';
import { TemplateSuggestions, useTemplateSuggestions } from './TemplateSuggestions.tsx';
import { PollComposer, usePollReply } from './PollComposer.tsx';
import { WhatsAppComposer, useWhatsAppReply } from './WhatsAppComposer.tsx';
import { useSendShortcut } from './useSendShortcut.ts';

/** The pane's send, which its thread shows while it goes. */
type Send = ReturnType<typeof useSendMessage>;

type ComposerProps = {
  conversation: Conversation;
  send: Send;
  comment?: { id: string; note: boolean; switchTab: (note: boolean) => void };
};

/**
 * Tab in the editor switches to the note and Shift+Tab to the reply, as the old composer did. In
 * the tab it names already, where there is no reply, or while a `/` menu is open, Tab stays the
 * editor's.
 */
const tabSwitch =
  (note: boolean, notesOnly: boolean, onSwitch: (note: boolean) => void) =>
  (event: KeyboardEvent<HTMLFormElement>) => {
    const next = !event.shiftKey;

    if (
      event.key !== 'Tab' ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      !(event.target instanceof HTMLElement && event.target.isContentEditable) ||
      event.currentTarget.querySelector('.bn-suggestion-decorator') ||
      next === note ||
      (!next && notesOnly)
    )
      return;

    event.preventDefault();
    event.stopPropagation();
    onSwitch(next);
  };

/** Runs each key handler in turn, until one takes the key. */
const firstOf =
  (...handlers: ((event: KeyboardEvent<HTMLFormElement>) => void)[]) =>
  (event: KeyboardEvent<HTMLFormElement>) => {
    for (const handler of handlers) if (!event.defaultPrevented) handler(event);
  };

/**
 * A template's text as HTML paragraphs, one a line, for one picked from the popover. erxes-ui's
 * editor takes no blocks from outside, so only `/` inside it keeps a template's formatting.
 */
const paragraphs = (text: string) =>
  text
    .split('\n')
    .map(
      (line) =>
        `<p>${line.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</p>`,
    )
    .join('');

/**
 * Sends what the composer holds, unless `held`, and empties it at once with `renew`; a send that
 * fails puts it back. A note answers no message.
 */
const submitOf =
  ({
    conversation,
    send,
    draft,
    held,
    reply,
    poll,
    renew,
  }: {
    conversation: Conversation;
    send: Send;
    draft: ReturnType<typeof useDraft>;
    held: boolean;
    reply: ReturnType<typeof useWhatsAppReply>;
    poll: ReturnType<typeof usePollReply>;
    renew: () => void;
  }) =>
  (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();

    if (held) return;

    const { html, attachments, note } = draft;
    const quote = note ? null : draft.quote;

    draft.clear();
    renew();
    focusComposer();
    send.mutate(
      {
        conversationId: conversation.id,
        html,
        attachments,
        internal: note,
        ...reply.options,
        poll: poll.poll,
        replyToId: note ? undefined : draft.replyToId,
      },
      {
        onSuccess: () => {
          if (reply.enabled) reply.change('text');
          poll.setPoll(undefined);
        },
        onError: () => {
          draft.restore({ html, attachments, quote, note });
          renew();
        },
      },
    );
  };

/**
 * The editor's version and what starts a new one: each change from outside the editor (a send, a
 * template, the agent's draft) starts one with the content.
 */
const useRestart = (setHtml: (html: string) => void) => {
  const [version, setVersion] = useState(0);
  const renew = () => setVersion((count) => count + 1);

  const restart = (content: string) => {
    setHtml(content);
    renew();
    focusComposer();
  };

  return { version, renew, restart };
};

/** Whether two texts read the same, whatever their spacing. */
const sameText = (left: string, right: string) =>
  left.replaceAll(/\s+/g, ' ').trim() === right.replaceAll(/\s+/g, ' ').trim();

/**
 * Empties the reply once Send now sent the agent's draft, when the reply is still that draft, so
 * Send can't send it twice. A reply the member changed stays.
 */
const clearSent = (draft: ReturnType<typeof useDraft>, renew: () => void) => (content: string) => {
  if (!sameText(editorText(draft.html), content)) return;

  draft.clear();
  renew();
};

/** The message the reply answers, over the editor, with a button that drops it. */
const Quoted = ({ quote, onRemove }: { quote: Quote; onRemove: () => void }) => {
  const { t } = useTranslation('frontline');

  return (
    <div className="mx-3 mt-2 flex items-center gap-2 rounded-md border-l-2 border-primary bg-muted px-2 py-1 text-sm">
      <IconArrowBackUp className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        <span className="text-muted-foreground">{t('replying-to', 'Replying to')}: </span>
        {quote.text}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-6"
        aria-label={t('remove-quote', 'Remove quote')}
        onClick={onRemove}
      >
        <IconX />
      </Button>
    </div>
  );
};

const useComposer = ({ conversation, send, comment }: ComposerProps) => {
  const draft = useDraft(conversation, comment);
  const { html, attachments, note, setHtml } = draft;
  const mode: Mode = note ? 'note' : 'reply';
  const { version, renew, restart } = useRestart(setHtml);
  const sendTyping = useSendTyping(conversation.id);
  const empty = !editorText(html) && attachments.length === 0;
  const files = useComposerFiles(note, draft.attach);
  // A message waits for its files, so none is sent without one still uploading.
  // The send is the pane's, so one still going in another conversation holds nothing here.
  const busy = files.uploading || Boolean(sendingTo(send, conversation.id));

  const reply = useWhatsAppReply(
    !note && conversation.kind === 'whatsapp',
    attachments,
    editorText(html),
  );

  const poll = usePollReply(
    !note && !comment && conversation.kind === 'discord',
    attachments,
    editorText(html),
  );

  const held = empty || busy || Boolean(reply.error ?? poll.error);

  const switchTab = (toNote: boolean) => {
    if (comment) comment.switchTab(toNote);
    else draft.setNote(toNote);
    focusComposer();
  };

  const submit = submitOf({ conversation, send, draft, held, reply, poll, renew });

  const shortcut = useSendShortcut({ send: submit });

  const suggestions = useTemplateSuggestions({
    channelId: conversation.channelId,
    html,
    enabled: !note,
    onPick: (content) => restart(paragraphs(editorText(content))),
  });

  const agentDraft = {
    conversation,
    shown: !note && !comment,
    written: !empty,
    onUse: (content: string) => restart(paragraphs(content)),
    onSent: clearSent(draft, renew),
  };

  return {
    draft,
    html,
    attachments,
    note,
    setHtml,
    mode,
    version,
    sendTyping,
    files,
    busy,
    reply,
    poll,
    held,
    switchTab,
    restart,
    submit,
    shortcut,
    suggestions,
    agentDraft,
  };
};

/**
 * The reply box, a card under the thread as wide as it: Reply or Internal note on its top strip,
 * the editor, then one toolbar with Send. A reply goes to the customer; an internal note stays
 * with the team and can mention teammates, and it turns the card yellow and its button to Add
 * note, so it can't pass for a reply. As the member types a reply, the channel's templates that
 * match it show over the editor, and Enter on one puts it in place of the text. `/` opens the formatting, the channel's response templates
 * and, in a note, the teammates; `:` the emoji. Enter starts a new paragraph and Shift+Enter a new
 * line; Ctrl or ⌘ with Enter sends, and the cursor stays in the box. Files attach from the
 * paperclip, a paste or a drop, and Send waits for them. What is written stays as the
 * conversation's draft until it goes.
 */
export const Composer = ({ conversation, send, comment }: ComposerProps) => {
  const {
    draft,
    html,
    attachments,
    note,
    setHtml,
    mode,
    version,
    sendTyping,
    files,
    busy,
    reply,
    poll,
    held,
    switchTab,
    restart,
    submit,
    shortcut,
    suggestions,
    agentDraft,
  } = useComposer({ conversation, send, comment });

  return (
    <div className={comment ? undefined : 'mx-auto w-full max-w-4xl shrink-0 px-4 pt-2 pb-4'}>
      <form
        ref={shortcut}
        data-composer
        onSubmit={submit}
        onKeyDownCapture={firstOf(
          suggestions.onKeyDown,
          tabSwitch(note, draft.notesOnly, switchTab),
        )}
        {...files.cardHandlers}
        className={comment ? undefined : cardLook(note)}
      >
        {!comment && (
          <ModeBar
            mode={mode}
            notesOnly={draft.notesOnly}
            mail={conversation.kind === 'mail'}
            onChange={(value) => switchTab(value === 'note')}
          />
        )}
        <AgentDraftBar {...agentDraft} />
        {!note && draft.quote && <Quoted quote={draft.quote} onRemove={draft.unquote} />}
        {reply.enabled && <WhatsAppComposer reply={reply} conversationId={conversation.id} />}
        {poll.enabled && <PollComposer reply={poll} />}
        <TemplateSuggestions {...suggestions} />
        <ReplyEditor
          // A new editor per mode names itself for it, and one after each send starts empty.
          key={`${mode}-${version}`}
          note={note}
          initialContent={html}
          channelId={conversation.channelId}
          onChange={(value) => {
            setHtml(value);

            // A note stays with the team, so the visitor doesn't see it being written.
            if (!note && !comment) sendTyping();
          }}
        />
        <Toolbar
          conversation={conversation}
          comment={Boolean(comment)}
          note={note}
          disabled={held}
          busy={busy}
          files={files}
          attachments={attachments}
          onAttachments={draft.setAttachments}
          onTemplate={(content) =>
            restart((editorText(html) ? html : '') + paragraphs(editorText(content)))
          }
        />
      </form>
    </div>
  );
};

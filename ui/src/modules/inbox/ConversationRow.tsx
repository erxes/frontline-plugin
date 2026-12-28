import { botText } from '@frontline/api/messenger/links';
import { Checkbox, cn, type CustomerContact, type RecordList, Tooltip, useFormat } from 'erxes-ui';
import { IconBrandFacebook } from '@tabler/icons-react';
import type { KeyboardEvent, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { CallPreview } from '@/calls/CallFields.tsx';
import { MemberAvatarPicker } from '~/shared/MemberPicker.tsx';
import { PersonAvatar, useMember } from '~/shared/Person.tsx';
import { sourceTint, SourceMark } from '~/shared/kinds.tsx';
import type { usePrefetch } from '~/shared/prefetch.ts';
import { useFacebookPost } from './facebookPost.ts';
import { useAssign } from './changes.ts';
import { useConversationName, useSource } from './ConversationIdentity.tsx';
import { useUnsentMail } from './unsentMail.ts';
import type { Conversation } from './queries.ts';
import { isIdle, RowTitle } from './ReplyDue.tsx';
import { RowTags } from './TagDot.tsx';

/** The list's row buttons carry the conversation's id, so the keys can move the focus between them. */
export const ROW = 'data-conversation-id';

/**
 * The customer's avatar, and in its place on hover or focus, or once any row is picked, a
 * checkbox for the bar's bulk actions.
 */
const Pick = ({
  kind,
  name,
  avatarUrl,
  picked,
  picking,
  onToggle,
}: {
  kind: string;
  name: string;
  avatarUrl?: string | null;
  picked: boolean;
  /** Whether any row is picked, so every row shows its checkbox. */
  picking: boolean;
  onToggle: () => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <span className="relative mt-3 grid size-9 shrink-0 place-items-center">
      <span
        className={
          picking ? 'opacity-0' : 'group-hover:opacity-0 group-has-focus-visible:opacity-0'
        }
      >
        <PersonAvatar
          name={name}
          src={avatarUrl}
          size="lg"
          className="size-9"
          fallbackClassName={sourceTint(kind)}
        />
      </span>
      <Checkbox
        aria-label={t('select-name', 'Select {{name}}', { name })}
        checked={picked}
        onCheckedChange={onToggle}
        className={cn(
          'absolute',
          !picking && 'opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100',
        )}
      />
    </span>
  );
};

/** The last message's text, else what it sent, as the old list said: Photo, Video, Audio or File. */
const usePreview = ({ content, attachmentType }: Conversation) => {
  const { t } = useTranslation('frontline');

  if (content || attachmentType === null) return content;

  const media = attachmentType.split('/')[0];

  if (media === 'image') return t('preview-photo', 'Photo');

  if (media === 'video') return t('preview-video', 'Video');

  if (media === 'audio') return t('preview-audio', 'Audio');

  return t('preview-file', 'File');
};

/** Reserve the end of the source line for the separate assignment button. */
const RowSource = ({
  conversation,
  source,
  others,
}: {
  conversation: Conversation;
  source: ReturnType<typeof useSource>;
  others: number;
}) => {
  const { t } = useTranslation('frontline');
  const { name } = useMember(conversation.assigneeId);

  return (
    <span
      className={cn(
        'mt-1 -ml-12 flex min-w-0 items-center gap-2 text-xs text-muted-foreground @max-[15rem]:flex-wrap @max-[15rem]:pr-0',
        others === 0 ? 'pr-8' : others === 1 ? 'pr-11' : 'pr-16',
      )}
    >
      <SourceMark kind={conversation.kind} label={source.short} />
      <span className="min-w-0 flex-1 truncate @max-[15rem]:basis-full">{source.account}</span>
      <RowTags tagIds={conversation.tagIds} />
      {name && (
        <span className="sr-only">{t('assigned-to', 'Assigned to {{name}}', { name })}</span>
      )}
    </span>
  );
};

/** A post's thumbnail, or the Facebook mark where it has no image. */
const PostThumb = ({ imageUrl }: { imageUrl?: string | null }) =>
  imageUrl ? (
    <img
      src={imageUrl}
      alt=""
      loading="lazy"
      className="size-4.5 shrink-0 rounded-sm object-cover"
    />
  ) : (
    <span className="grid size-4.5 shrink-0 place-items-center rounded-sm bg-muted">
      <IconBrandFacebook className="size-3 text-muted-foreground" aria-hidden />
    </span>
  );

/** The post a comment thread hangs under, on its own line; the list renders only rows in view. */
const FacebookPostContext = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const post = useFacebookPost(conversation);

  if (post.isPending)
    return (
      <span className="flex h-4.5 min-w-0 items-center gap-1.5">
        <span aria-hidden className="size-4.5 shrink-0 rounded-sm bg-muted" />
        <span aria-hidden className="h-3 min-w-0 flex-1 animate-pulse rounded-sm bg-muted" />
        <span className="sr-only">{t('loading-facebook-post', 'Loading Facebook post')}</span>
      </span>
    );

  const text = post.data?.content.trim().replaceAll(/\s+/g, ' ');

  return (
    <span className="flex h-4.5 min-w-0 items-center gap-1.5 text-xs leading-4.5 text-muted-foreground">
      <PostThumb imageUrl={post.data?.imageUrl} />
      <span className="min-w-0 flex-1 truncate">
        {post.data
          ? text || t('facebook-post-kind-label', 'Facebook post')
          : t('post-unavailable', 'Post unavailable')}
      </span>
    </span>
  );
};

/** Marks a conversation where the member left a mail unsent. */
const UnsentMark = ({ conversationId }: { conversationId: string }) => {
  const { t } = useTranslation('frontline');

  return (
    useUnsentMail(conversationId) && (
      <span className="shrink-0 text-xs font-medium text-destructive-text">
        {t('unsent-draft', 'Draft')}
      </span>
    )
  );
};

const Preview = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const unread = !conversation.isRead;
  const preview = usePreview(conversation);
  const { callDirection, callStatus, missedCallCount } = conversation;

  return (
    <span className="flex min-h-5 min-w-0 items-center gap-2">
      {conversation.kind === 'mail' && <UnsentMark conversationId={conversation.id} />}
      {callDirection && callStatus ? (
        <CallPreview direction={callDirection} status={callStatus} />
      ) : (
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-sm',
            unread ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          {conversation.customerRespondedLast ? preview : botText(preview, (_, label) => label)}
        </span>
      )}
      {missedCallCount !== null && missedCallCount > 1 && (
        <span className="shrink-0 text-xs font-medium text-destructive-text tabular-nums">
          ×{missedCallCount}
        </span>
      )}
      {unread && (
        <span className="size-2 shrink-0 rounded-full bg-primary">
          <span className="sr-only">{t('unread', 'Unread')}</span>
        </span>
      )}
    </span>
  );
};

/** What the list reads once for every row: what is open and picked, and what to do. */
export type RowHandlers = {
  openId: string | null;
  /** The time to the minute, so a row knows how long its customer has waited. */
  now: number;
  selection: ReturnType<typeof RecordList.useSelection>;
  picking: boolean;
  select: (conversation: Conversation) => void;
  prefetch: ReturnType<typeof usePrefetch<Conversation>>;
  onKeyDown: (event: KeyboardEvent) => void;
};

/** The full names and idle time stay available on focus even in a narrow list. */
const RowTip = ({
  name,
  source,
  idleSince,
  children,
}: {
  name: string;
  source: string;
  idleSince?: Date;
  children: ReactElement;
}) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  return (
    <Tooltip.Provider>
      <Tooltip>
        <Tooltip.Trigger render={children} />
        <Tooltip.Content side="right" className="max-w-64 break-words">
          <span className="block font-medium">{name}</span>
          {source}
          {idleSince && (
            <span className="block">
              {t('idle-since', 'Idle · Last public message {{when}}', {
                when: format.dateTime(idleSince),
              })}
            </span>
          )}
        </Tooltip.Content>
      </Tooltip>
    </Tooltip.Provider>
  );
};

/**
 * One conversation as the old inbox showed it, the customer's avatar beside its summary.
 * Pointing at a row, or moving to it, loads its messages, so it opens at once; the arrow keys move on.
 */
export const ConversationRow = ({
  conversation,
  customer,
  handlers: { openId, now, selection, picking, select, prefetch, onKeyDown },
}: {
  conversation: Conversation;
  customer: CustomerContact | undefined;
  handlers: RowHandlers;
}) => {
  const { t } = useTranslation('frontline');
  const name = useConversationName(conversation, customer);
  const open = openId === conversation.id;
  const picked = selection.has(conversation.id);
  const assign = useAssign();
  const source = useSource(conversation);
  const others = conversation.participantIds.filter((id) => id !== conversation.assigneeId);

  return (
    // Inset rounded rows with a gap of their own, not a rule under each: the open one is a filled
    // card with the primary edge, and the keys' focus rings the whole row.
    <div
      className={cn(
        'group @container relative mx-2 my-px flex items-start gap-3 rounded-lg px-2.5 transition-colors hover:bg-accent/60',
        'has-focus-visible:ring-2 has-focus-visible:ring-ring',
        open && 'bg-accent hover:bg-accent',
        picked && 'bg-primary/10 hover:bg-primary/10',
        open &&
          'before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-primary',
      )}
    >
      <Pick
        kind={conversation.kind}
        name={name}
        avatarUrl={customer?.avatarUrl}
        picked={picked}
        picking={picking}
        onToggle={() => selection.toggle(conversation.id)}
      />
      <RowTip
        name={name}
        source={source.full}
        idleSince={isIdle(conversation, now) ? conversation.lastMessageAt : undefined}
      >
        <button
          type="button"
          {...{ [ROW]: conversation.id }}
          aria-current={open ? 'true' : undefined}
          onClick={() => select(conversation)}
          {...prefetch(conversation)}
          onKeyDown={onKeyDown}
          className="flex min-w-0 flex-1 flex-col gap-1 py-2.5 text-left outline-none @max-[15rem]:pb-9"
        >
          <RowTitle conversation={conversation} name={name} now={now} />
          <Preview conversation={conversation} />
          {conversation.kind === 'facebook-post' && (
            <FacebookPostContext conversation={conversation} />
          )}
          <RowSource conversation={conversation} source={source} others={others.length} />
        </button>
      </RowTip>
      <span className="absolute right-2 bottom-1.5">
        <MemberAvatarPicker
          value={conversation.assigneeId}
          participants={others}
          onValueChange={(assigneeId) => assign.mutate({ ids: [conversation.id], assigneeId })}
          noneLabel={t('unassigned', 'Unassigned')}
          label={(assignee) =>
            assignee
              ? t('assigned-to', 'Assigned to {{name}}', { name: assignee })
              : t('unassigned', 'Unassigned')
          }
        />
      </span>
    </div>
  );
};

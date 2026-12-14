import {
  IconBrandFacebook,
  IconChevronDown,
  IconChevronUp,
  IconExternalLink,
} from '@tabler/icons-react';
import {
  Button,
  buttonVariants,
  Card,
  cn,
  RelativeDateDisplay,
  ScrollArea,
  Skeleton,
} from 'erxes-ui';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type FacebookPost, useFacebookPost } from './facebookPost.ts';
import { FacebookPostImage } from './FacebookPostImage.tsx';
import type { Conversation } from './queries.ts';

/** Which threads the member folded the post on, kept while the page is open. */
const collapsedByConversation = new Map<string, boolean>();

const PostSurface = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div
    className={cn('w-full overflow-hidden rounded-xl border border-border bg-border', className)}
  >
    <Card className="h-full w-full overflow-hidden">{children}</Card>
  </div>
);

const PageMark = () => (
  <span className="grid size-7.5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
    <IconBrandFacebook className="size-4.5" aria-hidden />
  </span>
);

/** The post on Facebook, in a new tab; nothing when Meta gave no link. */
const OpenPost = ({
  permalink,
  compact = false,
}: {
  permalink: string | null;
  compact?: boolean;
}) => {
  const { t } = useTranslation('frontline');
  const label = t('open-facebook-post', 'Open post');

  if (!permalink) return null;

  return (
    <a
      href={permalink}
      target="_blank"
      rel="noreferrer"
      aria-label={compact ? label : undefined}
      className={cn(
        buttonVariants({ variant: compact ? 'ghost' : 'outline', size: compact ? 'icon' : 'sm' }),
        compact ? 'size-8 shrink-0' : 'h-7 shrink-0 gap-1.5',
      )}
    >
      <IconExternalLink aria-hidden />
      {!compact && label}
    </a>
  );
};

const CollapseButton = ({ collapsed, onClick }: { collapsed: boolean; onClick: () => void }) => {
  const { t } = useTranslation('frontline');

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-8 shrink-0"
      aria-label={collapsed ? t('expand-post', 'Expand post') : t('collapse-post', 'Collapse post')}
      aria-expanded={!collapsed}
      onClick={onClick}
    >
      {collapsed ? <IconChevronDown aria-hidden /> : <IconChevronUp aria-hidden />}
    </Button>
  );
};

const PostUnavailable = ({ pageName }: { pageName: string }) => {
  const { t } = useTranslation('frontline');

  return (
    <PostSurface>
      <div className="flex min-w-0 items-center gap-2 px-3 py-2">
        <PageMark />
        <span className="min-w-0 flex-1 truncate text-sm leading-relaxed font-semibold text-foreground">
          {pageName}
        </span>
      </div>
      <div className="px-3 pt-1 pb-3">
        <output className="text-sm/relaxed text-muted-foreground">
          {t('post-unavailable', 'Post unavailable')}
        </output>
      </div>
    </PostSurface>
  );
};

/** One line: the post's thumbnail, the page and the start of its text. */
const CollapsedPost = ({
  post,
  pageName,
  onExpand,
}: {
  post: FacebookPost;
  pageName: string;
  onExpand: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <PostSurface className="h-13">
      <div className="flex h-full min-w-0 items-center gap-2 px-2.5">
        {post.imageUrl && !imageFailed ? (
          <img
            src={post.imageUrl}
            alt=""
            onError={() => setImageFailed(true)}
            className="size-8 shrink-0 rounded-md object-cover"
          />
        ) : (
          <PageMark />
        )}
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <p className="truncate text-xs leading-5 text-muted-foreground">
            {pageName} · {t('facebook-post-kind-label', 'Facebook post')}
          </p>
          <p className="truncate text-sm/relaxed text-foreground">{post.content}</p>
        </div>
        <OpenPost permalink={post.permalink} compact />
        <CollapseButton collapsed onClick={onExpand} />
      </div>
    </PostSurface>
  );
};

/** The post's text, two lines until the member asks for the rest, as on Facebook. */
const PostText = ({ content }: { content: string }) => {
  const { t } = useTranslation('frontline');
  const [open, setOpen] = useState(false);
  const [clamped, setClamped] = useState(false);

  /** Whether two lines hide part of the text, measured as the clamped paragraph mounts. */
  const measure = (node: HTMLParagraphElement | null) => {
    if (node && !open) setClamped(node.scrollHeight > node.clientHeight);
  };

  return (
    <div className="px-3 pb-3">
      <p
        ref={measure}
        className={cn(
          'text-sm/relaxed break-words whitespace-pre-wrap text-foreground',
          open ? 'max-h-60 overflow-y-auto' : 'line-clamp-2',
        )}
      >
        {content}
      </p>
      {(clamped || open) && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="text-sm/relaxed font-semibold text-muted-foreground hover:underline"
        >
          {open ? t('see-less', 'See less') : t('see-more', 'See more')}
        </button>
      )}
    </div>
  );
};

const ExpandedPost = ({
  post,
  pageName,
  onCollapse,
}: {
  post: FacebookPost;
  pageName: string;
  onCollapse: () => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <PostSurface>
      <div className="flex min-w-0 items-center gap-2 px-3 py-2">
        <PageMark />
        <div className="flex min-w-0 flex-1 items-baseline gap-2 overflow-hidden">
          <span className="truncate text-sm leading-relaxed font-semibold text-foreground">
            {pageName}
          </span>
          <span className="shrink-0 truncate text-xs leading-5 text-muted-foreground">
            {t('facebook-post-kind-label', 'Facebook post')}
            {post.createdAt && (
              <>
                {' · '}
                <RelativeDateDisplay.Value value={post.createdAt} />
              </>
            )}
          </span>
        </div>
        <OpenPost permalink={post.permalink} />
        <CollapseButton collapsed={false} onClick={onCollapse} />
      </div>
      {post.content && <PostText key={post.id} content={post.content} />}
      {post.imageUrl && <FacebookPostImage imageUrl={post.imageUrl} />}
    </PostSurface>
  );
};

/** Separates the attached post from the comments it started. */
const CommentsDivider = () => {
  const { t } = useTranslation('frontline');

  return (
    <div className="mx-auto w-full max-w-4xl px-4">
      <div className="flex items-center gap-3 py-3">
        <hr className="flex-1 border-border" />
        <span className="text-xs font-medium leading-5 text-muted-foreground">
          {t('comments-on-this-post', 'Comments on this post')}
        </span>
        <hr className="flex-1 border-border" />
      </div>
    </div>
  );
};

const PostSkeleton = () => (
  <PostSurface>
    <div className="flex items-center gap-2 px-3 py-2">
      <Skeleton radius="circle" className="size-7.5 shrink-0" />
      <Skeleton className="h-4 w-2/5" />
    </div>
    <div className="px-3 pb-3">
      <Skeleton className="h-10 w-full" />
      <Skeleton radius="lg" className="mt-3 h-37.5 w-full" />
    </div>
  </PostSurface>
);

/** The Facebook post at the top of a comment thread, read from the connected page. */
export const FacebookPostPreview = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const post = useFacebookPost(conversation);
  const pageName = conversation.integrationName;

  const [collapsed, setCollapsed] = useState(
    () => collapsedByConversation.get(conversation.id) ?? false,
  );

  const toggle = () => {
    collapsedByConversation.set(conversation.id, !collapsed);
    setCollapsed(!collapsed);
  };

  return (
    <>
      <ScrollArea
        render={<section />}
        aria-label={t('facebook-post-preview', 'Facebook post preview')}
        className="min-h-0"
        fitWidth
      >
        <div className="mx-auto w-full max-w-4xl px-4 py-2">
          {post.isPending ? (
            <PostSkeleton />
          ) : !post.data ? (
            <PostUnavailable pageName={pageName} />
          ) : collapsed ? (
            <CollapsedPost post={post.data} pageName={pageName} onExpand={toggle} />
          ) : (
            <ExpandedPost post={post.data} pageName={pageName} onCollapse={toggle} />
          )}
        </div>
      </ScrollArea>
      <CommentsDivider />
    </>
  );
};

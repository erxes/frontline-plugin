import { ORPCError } from '@orpc/client';
import { IconAlertTriangle, IconPlus, IconRefresh, IconSearchOff } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Empty,
  Kbd,
  RelativeDateDisplay,
  Spinner,
  useListFilterParams,
  usePageHotkey,
} from 'erxes-ui';
import { type ReactNode, type UIEvent, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import type { Paging } from './paging.ts';

/** Restore each filtered list on Back. Opening its side panel keeps the same scroll box. */
export const useListScroll = () => {
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);

  params.delete('panel');
  const filters = params.toString();
  const cache = useQueryClient();
  const root = useRef<HTMLDivElement>(null);
  // Removing the filter bar on navigation can clamp scrollTop before cleanup.
  const top = useRef(0);

  const restore = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) return;

      // Keep the offset alongside the cached pages while a record is open.
      root.current = node;
      const key = ['frontline', 'scroll', pathname, filters];
      top.current = cache.getQueryData<number>(key) ?? 0;

      const frame = requestAnimationFrame(() => {
        node.scrollTop = top.current;
      });

      return () => {
        root.current = null;
        cancelAnimationFrame(frame);
        cache.setQueryData(key, top.current);
      };
    },
    [cache, pathname, filters],
  );

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    top.current = event.currentTarget.scrollTop;
  };

  return { root, restore, onScroll };
};

/** Keep the page trigger inside the scrolling rows and bulk actions outside. */
export const PagedList = ({ paging, children }: { paging: Paging; children: ReactNode }) => {
  const { restore, onScroll } = useListScroll();

  return (
    <div
      ref={paging.isPending ? undefined : restore}
      onScroll={onScroll}
      className="min-h-0 flex-1 overflow-y-auto"
    >
      <LoadPage paging={paging} newer />
      {children}
      <LoadPage paging={paging} />
    </div>
  );
};

/** What an empty list says: "No results" while filtered, otherwise `title` and how to start. */
export const ListEmpty = ({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) => {
  const { t } = useTranslation('frontline');
  const { filter, search: text } = useListFilterParams();
  const search = Boolean(filter ?? text);

  return (
    <Empty variant="outline" className="m-3">
      <Empty.Header>
        <Empty.Media>{search ? <IconSearchOff /> : icon}</Empty.Media>
        <Empty.Title>{search ? t('no-results-found', 'No results found') : title}</Empty.Title>
        <Empty.Description>
          {search ? t('try-different-search-term', 'Try a different search term') : description}
        </Empty.Description>
      </Empty.Header>
      {!search && action && <Empty.Content>{action}</Empty.Content>}
    </Empty>
  );
};

/**
 * "Try again" under a failed load; it refetches every query on screen that failed, or runs `retry`
 * when one is given, and spins until they settle. The API's refusals, such as a missing
 * permission, get none: asking again changes nothing.
 */
export const RetryButton = ({ error, retry }: { error: Error; retry?: () => void }) => {
  const { t } = useTranslation('frontline');
  const queryClient = useQueryClient();

  const asking = useMutation({
    mutationFn: async () =>
      retry
        ? retry()
        : queryClient.refetchQueries({
            type: 'active',
            predicate: (query) => query.state.status === 'error',
          }),
  });

  if (error instanceof ORPCError && error.status < 500) {
    return null;
  }

  return (
    <Button variant="outline" size="sm" disabled={asking.isPending} onClick={() => asking.mutate()}>
      <IconRefresh className={asking.isPending ? 'animate-spin' : undefined} />
      {t('try-again', 'Try again')}
    </Button>
  );
};

/**
 * What a page shows when its query failed: the API's message in an outlined empty state, and
 * Try again, which runs `retry` when given.
 */
export const ListError = ({ error, retry }: { error: Error; retry?: () => void }) => {
  const { t } = useTranslation('frontline');

  return (
    <Empty variant="outline" className="m-3" role="alert">
      <Empty.Header>
        <Empty.Media>
          <IconAlertTriangle />
        </Empty.Media>
        <Empty.Title>{t('could-not-load', 'Could not load this page')}</Empty.Title>
        <Empty.Description>{error.message}</Empty.Description>
      </Empty.Header>
      <Empty.Content>
        <RetryButton error={error} retry={retry} />
      </Empty.Content>
    </Empty>
  );
};

/** A row's last change as "3 days ago", cut to fit its column, with the full date on hover. */
export const RowDate = ({ date }: { date: Date }) => (
  <span className="flex w-28 shrink-0 text-muted-foreground">
    <RelativeDateDisplay value={date.toISOString()}>
      <RelativeDateDisplay.Value value={date.toISOString()} />
    </RelativeDateDisplay>
  </span>
);

/** A list's create button, with C as its shortcut, for members who may create; others see none. */
export const CreateButton = ({
  allowed,
  label,
  onClick,
}: {
  allowed: boolean;
  label: string;
  onClick: () => void;
}) => {
  usePageHotkey('c', onClick, { when: () => allowed });

  if (!allowed) return null;

  return (
    <Button onClick={onClick}>
      <IconPlus />
      {label}
      <Kbd>C</Kbd>
    </Button>
  );
};

/** How far ahead of the list's end the next page starts loading, so scrolling never waits on it. */
const AHEAD = '600px';

/**
 * The edge of a paged list: under it, the next page loads as the member scrolls near; with
 * `newer`, above it, a page the list dropped loads back. A spinner shows while it loads, and
 * Try again when it failed. Nothing when there is no such page.
 */
export const LoadPage = ({ paging, newer = false }: { paging: Paging; newer?: boolean }) => {
  const { t } = useTranslation('frontline');
  const more = newer ? paging.hasPreviousPage : paging.hasNextPage;
  const loading = newer ? paging.isFetchingPreviousPage : paging.isFetchingNextPage;
  const failed = newer ? paging.isFetchPreviousPageError : paging.isFetchNextPageError;
  const load = newer ? paging.fetchPreviousPage : paging.fetchNextPage;

  // The edge in view asks for its page; once that page is in, a new edge renders and asks again.
  const edge = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || !more || loading || failed) return;

      const observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;

          observer.disconnect();
          void load();
        },
        { rootMargin: `${AHEAD} 0px` },
      );

      observer.observe(element);

      return () => observer.disconnect();
    },
    [more, loading, failed, load],
  );

  if (!more) return null;

  return (
    <div ref={edge} className="flex h-12 shrink-0 items-center justify-center">
      {failed ? (
        <Button variant="ghost" size="sm" onClick={() => void load()}>
          {t('page-failed', 'That page did not load. Try again')}
        </Button>
      ) : (
        loading && <Spinner aria-label={t('loading', 'Loading')} />
      )}
    </div>
  );
};

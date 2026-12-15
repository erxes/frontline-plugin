import type { QueryClient } from '@tanstack/react-query';
import {
  Badge,
  Collapsible,
  listFilterQuery,
  Sidebar,
  storedFamily,
  type TConditionGroup,
  type TConditionRule,
  useFormat,
} from 'erxes-ui';
import { useAtom } from 'jotai';
import { useQueryStates } from 'nuqs';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { z } from 'zod';
import { inboxPage } from '~/pages.ts';
import { PLUGIN } from '~/plugin.ts';
import { useInboxAccess } from '~/shared/inboxes.ts';
import { listPath } from '~/shared/listPath.ts';
import { usePrefetch } from '~/shared/prefetch.ts';
import { prefetchInbox } from './queries.ts';

/** Whether each sidebar group is open, remembered in the browser as the old sidebar did. */
const groupOpen = storedFamily({
  key: `${PLUGIN}:inbox-group`,
  schema: z.boolean(),
  initial: true,
});

/** The inbox filtered by `rules`, as the filter bar keeps it in the address. */
const filterOf = (...rules: TConditionRule[]): TConditionGroup => ({ match: 'all', rules });

/** The rule that narrows the inbox to one kind of integration, such as `messenger`. */
export const kindRule = (kind: string): TConditionRule => ({
  path: 'subject.kind',
  op: 'in',
  value: [kind],
});

/** The inbox filter in the address, to compare a link's rule with. */
const useOpenFilter = () => {
  const [{ advanced }] = useQueryStates(listFilterQuery);

  return JSON.stringify(advanced);
};

/** Whether the inbox filter in the address is exactly `rules`. */
export const useIsFilteredBy = () => {
  const open = useOpenFilter();

  return (...rules: TConditionRule[]) => open === JSON.stringify(filterOf(...rules));
};

/** Unknown badges reserve space without announcing an invented count. */
export const Count = ({
  count,
  label,
  compact,
}: {
  count: number | undefined;
  label?: string;
  compact?: boolean;
}) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  if (count === 0) return null;

  if (count === undefined)
    return (
      <span
        aria-hidden
        className="ml-auto w-5 shrink-0 text-center text-muted-foreground"
        title={t('count-unavailable', 'Count unavailable')}
      >
        …
      </span>
    );

  const title = label ?? t('unread-count', '{{count}} unread', { count });
  const value = count > 999 ? '999+' : format.number(count);

  if (compact)
    return (
      <span className="shrink-0 text-xs tabular-nums" aria-label={title} title={title}>
        {value}
      </span>
    );

  return (
    <Badge variant="secondary" className="ml-auto shrink-0" aria-label={title} title={title}>
      {value}
    </Badge>
  );
};

/** The inbox page at `to` and its first page of conversations. */
const loadInbox = (queryClient: QueryClient, to: string) =>
  Promise.all([inboxPage(), prefetchInbox(queryClient, to)]);

/** Loads the inbox a sidebar link leads to as the member points at it: `{...prefetch(to)}`. */
export const usePrefetchInbox = () => usePrefetch(loadInbox);

/**
 * Whether the inbox at `path` shows `rules` now, and the link that turns them on, or off when
 * they are.
 */
export const useFilterLink = (path: string, ...rules: TConditionRule[]) => {
  const { pathname } = useLocation();
  const filteredBy = useIsFilteredBy();
  const active = pathname === path && filteredBy(...rules);

  return { active, to: active ? path : listPath(path, ...rules) };
};

/** A queue filters the inbox the member may open. */
export const FilterLink = ({
  name,
  icon,
  rule,
  count,
  label,
  path,
}: {
  name: string;
  icon: ReactNode;
  rule: TConditionRule;
  count: number | undefined;
  label?: string;
  path: string;
}) => {
  const { active, to } = useFilterLink(path, rule);
  const prefetch = usePrefetchInbox();

  return (
    <Sidebar.MenuItem>
      <Sidebar.MenuButton
        isActive={active}
        tooltip={name}
        tooltipVisibility="always"
        render={<Link to={to} aria-current={active ? 'page' : undefined} {...prefetch(to)} />}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <Count count={count} label={label} />
      </Sidebar.MenuButton>
    </Sidebar.MenuItem>
  );
};

/**
 * A sidebar group whose label folds it, as the old Work queue, My inbox and Team inbox did, with
 * an `action` button at the label's end.
 */
export const NavGroup = ({
  id,
  label,
  action,
  children,
}: {
  id: string;
  label: string;
  action?: ReactNode;
  children: ReactNode;
}) => {
  const [open, setOpen] = useAtom(groupOpen(`${useInboxAccess()}:${id}`));

  return (
    <Collapsible open={open} onOpenChange={setOpen} render={<Sidebar.Group variant="compact" />}>
      <Collapsible.Trigger nativeButton={false} render={<Sidebar.GroupLabel />}>
        <Collapsible.TriggerIcon />
        {label}
      </Collapsible.Trigger>
      {action}
      <Collapsible.Panel>
        <Sidebar.GroupContent>
          <Sidebar.Menu aria-label={label}>{children}</Sidebar.Menu>
        </Sidebar.GroupContent>
      </Collapsible.Panel>
    </Collapsible>
  );
};

import {
  listFilterQuery,
  type TConditionGroup,
  type TConditionRule,
  useListFilterParams,
} from 'erxes-ui';
import { createLoader, createSerializer, parseAsString } from 'nuqs';
import { useDeferredValue } from 'react';
import { PLUGIN } from '~/plugin.ts';
import { channelPath } from './channelScope.ts';

/** The address parameter naming the pipeline the tickets page shows. */
export const PIPELINE_PARAM = 'pipeline';

export const TICKETS_PATH = `/${PLUGIN}/tickets`;

export const INBOX_PATH = `/${PLUGIN}/inbox`;

const listParams = { ...listFilterQuery, [PIPELINE_PARAM]: parseAsString };

const serialize = createSerializer(listParams);

const parse = createLoader(listParams);

/** A filter bar's params for its list's query, as `useListFilterParams` reads them. */
export type FilterParams = ReturnType<typeof useListFilterParams>;

/**
 * What a list at `to` reads from its address: the filter bar's params, as `useListFilterParams`
 * gives them on that page, and the pipeline. A link loads its list's first page with them.
 */
export const listParamsOf = (to: string) => {
  const { advanced, searchValue, [PIPELINE_PARAM]: pipeline } = parse(new URL(to, location.origin));

  return {
    params: {
      filter: advanced?.rules.length ? JSON.stringify(advanced) : undefined,
      search: searchValue || undefined,
    } satisfies FilterParams,
    pipeline,
  };
};

/**
 * The filter bar's params, a change held back while the list it asks for loads: the old rows stay
 * on screen until the new ones are in, instead of a skeleton.
 */
export const useListParams = (channelId: string | null = null) => {
  const { filter, search } = useListFilterParams();

  return {
    filter: useDeferredValue(inChannel(filter, channelId)),
    search: useDeferredValue(search),
  };
};

/**
 * The filter bar's `filter` narrowed to `channelId`, for a list inside a channel: the channel's
 * rule beside the bar's own group, which keeps its "any" or "all".
 */
const inChannel = (filter: string | undefined, channelId: string | null) => {
  if (!channelId) return filter;

  const rule = JSON.stringify(channelRule(channelId));

  return `{"match":"all","rules":[${rule}${filter ? `,${filter}` : ''}]}`;
};

/** The rules that keep a date field `path` in the report's half-open interval. */
export const between = (path: string, { from, to }: { from: Date; to: Date }): TConditionRule[] => [
  { path, op: 'gte', value: from.toISOString() },
  { path, op: 'lt', value: to.toISOString() },
];

/** Whether a rule of `group`, at any depth, is on `path`. */
export const filtersOn = (group: TConditionGroup | null, path: string): boolean =>
  group?.rules.some((part) => ('rules' in part ? filtersOn(part, path) : part.path === path)) ??
  false;

/** The filter bar's `group` narrowed by `rule` too; a group that takes any rule stays whole. */
export const narrowed = (group: TConditionGroup | null, rule: TConditionRule): TConditionGroup => {
  if (!group?.rules.length) return { match: 'all', rules: [rule] };

  return { match: 'all', rules: [...(group.match === 'all' ? group.rules : [group]), rule] };
};

/** A list narrowed to the channel `id`. */
export const channelRule = (id: string): TConditionRule => ({
  path: 'subject.channelId',
  op: 'in',
  value: [id],
});

/** The list at `path` narrowed to `rules`, as its filter bar keeps them in the address. */
export const listPath = (path: string, ...rules: TConditionRule[]) =>
  serialize(path, { advanced: { match: 'all', rules } });

/** The tickets of `pipeline`, narrowed to `rules` (rules or nested groups) when given. */
export const ticketsPath = (pipeline: string, rules: TConditionGroup['rules'] = []) =>
  serialize(TICKETS_PATH, {
    [PIPELINE_PARAM]: pipeline,
    advanced: rules.length ? { match: 'all', rules } : null,
  });

/** The tickets of `pipeline` inside its channel `channelId`. */
export const channelTicketsPath = (channelId: string, pipeline: string) =>
  serialize(channelPath(channelId, 'tickets'), { [PIPELINE_PARAM]: pipeline });

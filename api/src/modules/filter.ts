import type { ConditionGroup } from '@erxes/core-contract';
import { sql } from 'drizzle-orm';
import {
  compileColumn,
  compileGroup,
  escapeLike,
  type FilterContext,
  type FilterFields,
  FilterParam,
  invalidFilter,
} from '@erxes/plugin-sdk/filter';
import { z } from 'zod';

/** A LIKE pattern for values containing `text`. */
export const likeText = (text: string) => `%${escapeLike(text)}%`;

/**
 * What a list's filter bar holds (erxes-ui's `useListFilterParams()`): core's condition group as
 * JSON, its rules on the paths the UI's `ListFilter` fields name, and a search. The SDK's
 * `compileFilter` turns the group into SQL.
 */
export const FilterInput = {
  search: z.string().trim().max(200).optional(),
  filter: FilterParam.optional(),
};

/** Whether a rule of `group`, at any depth, is on `path`: a list's default gives way to it. */
export const filtersBy = (group: ConditionGroup | undefined, path: string): boolean =>
  group?.rules.some((part) => ('rules' in part ? filtersBy(part, path) : part.path === path)) ??
  false;

const Instant = z.iso.datetime({ offset: true });

/** Report links carry exact instants. Leave ordinary calendar days to the SDK. */
export const compileFilter = (
  fields: FilterFields,
  group: ConditionGroup | undefined,
  context: FilterContext,
) => {
  if (!group) return undefined;

  return compileGroup(group, (rule) => {
    const { path, op, value } = rule;
    const field = fields[path];

    if (!field) throw invalidFilter(`Unknown field: ${path}`);

    if (rule.where) throw invalidFilter(`${path} has no related records to narrow`);

    if (
      field.type === 'date' &&
      !field.dateOnly &&
      (op === 'gte' || op === 'lt') &&
      Instant.safeParse(value).success
    )
      return op === 'gte'
        ? sql`${field.expr} >= ${value}::timestamptz`
        : sql`${field.expr} < ${value}::timestamptz`;

    return compileColumn(field, path, rule, context);
  });
};

import { CUSTOM_OBJECT_PREFIX, type DataExtensionField, holdsMany } from '@erxes/core-contract';
import {
  contactSearchQueries,
  memberQueries,
  orpc as core,
  productSearchQueries,
} from '@erxes/core-contract/client';
import { skipToken, useQuery } from '@tanstack/react-query';
import { useContactOptions, useMemberOptions, useProductOptions, type TDataValue } from 'erxes-ui';

/** Where a relation or member field picks its records from. */
type RecordSource =
  | { kind: 'contact'; type: 'customer' | 'company' }
  | { kind: 'product' }
  | { kind: 'member' }
  | { kind: 'custom'; objectKey: string };

const CORE_SOURCES: Record<string, RecordSource> = {
  'core.customer': { kind: 'contact', type: 'customer' },
  'core.company': { kind: 'contact', type: 'company' },
  'core.product': { kind: 'product' },
  'core.member': { kind: 'member' },
};

/**
 * The records a field picks from: team members, or the relation's linked type. A relation to a
 * plugin's record type has no lookup here, as in core, so it gets none and only shows.
 */
export const recordSourceOf = (field: DataExtensionField): RecordSource | null => {
  if (field.type === 'member') return { kind: 'member' };

  if (field.type !== 'relation' || !field.relation) return null;

  const target = field.relation.targetRecordType;
  const [owner, objectKey] = target.split('.');

  if (CORE_SOURCES[target]) return CORE_SOURCES[target];

  return owner === CUSTOM_OBJECT_PREFIX && objectKey ? { kind: 'custom', objectKey } : null;
};

/** Whether the field holds several ids: a relation's "many" side, or a member field set to several. */
export const picksMany = (field: DataExtensionField) =>
  field.type === 'member'
    ? Boolean(field.settings.multiple)
    : field.relation
      ? holdsMany(field.relation)
      : false;

/** The ids a value holds: one, or a list of them. */
export const pickedIds = (value: TDataValue | undefined): string[] =>
  typeof value === 'string'
    ? [value]
    : Array.isArray(value)
      ? value.filter((item) => typeof item === 'string')
      : [];

/** The value to save for the picked ids: one id, or the list on a "many" field; none clears it. */
export const pickedValue = (field: DataExtensionField, ids: string[]): TDataValue =>
  picksMany(field) ? (ids.length ? ids : null) : (ids[0] ?? null);

/** Records as picker options, each once, the picked ones first; one without a label by its id. */
const optionsOf = (...lists: { id: string; label: string | null }[][]) => [
  ...new Map(
    lists
      .flat()
      .map((record) => [record.id, { value: record.id, label: record.label ?? record.id }]),
  ).values(),
];

const NONE: never[] = [];

/** A custom object's records matching `search` (the first 100), and the picked ones. */
const useCustomRecordOptions = (objectKey: string | null, picked: string[], search: string) => {
  const found = useQuery(
    core.dataRecords.list.queryOptions({
      input: objectKey ? { objectKey, limit: 100, search: search.trim() || undefined } : skipToken,
      staleTime: 30_000,
    }),
  );

  const byIds = useQuery(
    core.dataRecords.list.queryOptions({
      input:
        objectKey && picked.length ? { objectKey, ids: picked.join(','), limit: 100 } : skipToken,
      staleTime: 30_000,
    }),
  );

  return {
    options: optionsOf(byIds.data?.data ?? NONE, found.data?.data ?? NONE),
    loading: objectKey !== null && found.isPending,
    error: found.error ?? byIds.error,
  };
};

/**
 * Picker options for a field's records, as core's own forms list them: customers, companies,
 * products, team members or a custom object's records. Null for a source with no lookup.
 */
export const useRecordOptions = (field: DataExtensionField, picked: string[], search: string) => {
  const source = recordSourceOf(field);

  const contacts = useContactOptions(
    contactSearchQueries,
    source?.kind === 'contact' ? source.type : null,
    picked,
    search,
  );

  const products = useProductOptions(
    productSearchQueries,
    source?.kind === 'product',
    picked,
    search,
  );

  const members = useMemberOptions(memberQueries, source?.kind === 'member', picked);

  const custom = useCustomRecordOptions(
    source?.kind === 'custom' ? source.objectKey : null,
    picked,
    search,
  );

  switch (source?.kind) {
    case 'contact':
      return contacts;
    case 'product':
      return products;
    case 'member':
      return members;
    case 'custom':
      return custom;
    default:
      return null;
  }
};

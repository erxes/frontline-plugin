import { contactQueries, orpc as core } from '@erxes/core-contract/client';
import { type QueryClient, queryOptions, useQueries, useQueryClient } from '@tanstack/react-query';
import { PLUGIN } from '~/plugin.ts';

type Ids = (string | null)[];

/** One core request per page. A missing customer stays missing instead of triggering a lookup per row. */
export const pageCustomersOptions = (client: QueryClient, page: Ids) => {
  const ids = [...new Set(page.flatMap((id) => id || []))].toSorted();

  return queryOptions({
    queryKey: [PLUGIN, 'page-customers', ids],
    queryFn: async ({ signal }) => {
      const { data } = await core.customers.list.call(
        { ids: ids.join(','), limit: ids.length },
        { signal },
      );

      for (const customer of data)
        client.setQueryData(contactQueries.customer(customer.id).queryKey, customer);

      return data;
    },
    enabled: ids.length > 0,
    staleTime: 60_000,
    retry: false,
  });
};

export const usePageCustomers = (pages: Ids[] = []) => {
  const client = useQueryClient();
  const seen = new Set<string | null>();

  const queries = pages.map((page) => {
    const ids = page.filter((id) => id && !seen.has(id));

    for (const id of ids) seen.add(id);

    return pageCustomersOptions(client, ids);
  });

  return useQueries({
    queries: queries.filter((query) => query.enabled),
    combine: (results) =>
      new Map(results.flatMap((result) => result.data ?? []).map((row) => [row.id, row])),
  });
};

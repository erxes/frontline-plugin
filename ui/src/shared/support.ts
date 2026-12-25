import { orpc as core } from '@erxes/core-contract/client';
import { useQuery } from '@tanstack/react-query';

/**
 * Whether erxes support is signed in, on a visit. They read what an owner reads and leave notes,
 * but the API refuses whatever they'd write to a customer, so the page offers none of it.
 */
export const useIsSupport = () =>
  useQuery({ ...core.auth.me.queryOptions(), staleTime: 60_000, retry: false }).data?.user
    .isSupport ?? false;

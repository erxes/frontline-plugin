import type { InferClientInputs, InferClientOutputs } from '@orpc/client';
import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { Client } from '@frontline/api';
import { useListFilterParams, useLiveSignal } from 'erxes-ui';
import { refresh } from '@/inbox/queries.ts';
import { orpc } from '~/orpc.ts';
import { type PageParam, pageOptions, usePaged } from '~/shared/paging.ts';
import { PLUGIN } from '~/plugin.ts';
import { useChange, useOptimistic } from '~/shared/hooks.ts';

type Outputs = InferClientOutputs<Client>['calls'];

export type Call = Outputs['get'];

export type Callback = Outputs['callbacks']['list']['calls'][number];

export type Queue = Outputs['queues']['list'][number];

export type QueueLive = NonNullable<Outputs['queues']['get']['live']>;

export type OperatorHistory = Outputs['queues']['get']['history'];

/** The pages under `/frontline/calls`. */
export const CALLS_PATH = `/${PLUGIN}/calls`;

/** The member's phone: the dial pad, the call they are on and its note. */
export const PHONE_PATH = `${CALLS_PATH}/phone`;

/**
 * The member's SIP lines, which the softphone signs in to. A refetch would sign the phone in
 * again, so they refresh only when the lines change.
 */
export const phoneLinesQuery = {
  ...orpc.calls.phone.lines.queryOptions({ input: {} }),
  retry: false,
  staleTime: Infinity,
};

/** Whether the member has a line, so the softphone's button sits in the page's bottom-right corner. */
export const useHasSoftphone = () => (useQuery(phoneLinesQuery).data?.length ?? 0) > 0;

const HALF_HOUR_MS = 30 * 60_000;

/**
 * The TURN servers the softphone dials and answers through. Their credentials expire a day after
 * the API asks Cloudflare and are renewed at half of that, so a page or the desktop app open for
 * days asks again every half hour, hidden too, as it takes calls hidden.
 */
const phoneIceServersQuery = {
  ...orpc.calls.phone.iceServers.queryOptions({ input: {} }),
  staleTime: HALF_HOUR_MS,
  refetchInterval: HALF_HOUR_MS,
  refetchIntervalInBackground: true,
};

/** Keeps the TURN servers fresh, and reads the latest when a call is dialled or answered. */
export const useIceServers = () => {
  const queryClient = useQueryClient();

  useQuery(phoneIceServersQuery);

  return () => queryClient.getQueryData(phoneIceServersQuery.queryKey) ?? [];
};

/**
 * What a call changes: the history, each call, the queues' boards and the member's extensions.
 * Not the softphone's lines, whose refetch would sign the phone in again.
 */
const CALL_KEYS = [
  orpc.calls.list.key(),
  orpc.calls.callbacks.key(),
  orpc.calls.get.key(),
  orpc.calls.queues.key(),
  orpc.calls.agents.key(),
  orpc.calls.ringing.key(),
];

/** Refetches the call queries when a PBX, CallPro or another member changes a call. */
export const useCallsSignal = () => {
  const queryClient = useQueryClient();

  useLiveSignal(PLUGIN, 'calls', () => {
    refresh(queryClient, CALL_KEYS);
  });
};

/**
 * The CallPro calls ringing in the member's channels. A call whose end CallPro never posts drops
 * out after the API's limit, so the list asks again while one rings.
 */
export const useCallProRinging = () => {
  useCallsSignal();

  return useQuery({
    ...orpc.calls.ringing.queryOptions({ input: {} }),
    // A member without `call.view` is refused; asking again won't change that.
    retry: false,
    refetchInterval: (query) => (query.state.data?.length ? 15_000 : false),
  }).data;
};

/** The calls the filter bar keeps, newest first, a page at a time. */
export const useCalls = () => {
  const params = useListFilterParams();

  useCallsSignal();

  return usePaged(
    useInfiniteQuery(
      orpc.calls.list.infiniteOptions({
        input: ({ cursor }: PageParam) => ({ ...params, cursor }),
        ...pageOptions,
      }),
    ),
    (page) => page.calls,
  );
};

/** The callers to call back the filter bar keeps, newest first, a page at a time. */
export const useCallbacks = () => {
  const params = useListFilterParams();

  useCallsSignal();

  return usePaged(
    useInfiniteQuery(
      orpc.calls.callbacks.list.infiniteOptions({
        input: ({ cursor }: PageParam) => ({ ...params, cursor }),
        ...pageOptions,
      }),
    ),
    (page) => page.calls,
  );
};

/** One call: every slot of its panel reads this query. */
export const useCall = (id: string) => {
  useCallsSignal();

  return useQuery(orpc.calls.get.queryOptions({ input: { id } }));
};

/**
 * Replaces a call's tags, its conversation's, one save at a time in the order they were picked.
 * The history and the call show them at once, so a second tag picked before the first saves keeps
 * both; a refusal puts them back. The inbox refetches the conversation's.
 */
export const useSetCallTags = () =>
  useMutation(
    orpc.calls.setTags.mutationOptions({
      scope: { id: 'frontline-call-tags' },
      ...useOptimistic(
        [orpc.calls.list.key(), orpc.calls.get.key(), orpc.conversations.key()],
        (queryClient, { id, tagIds }: InferClientInputs<Client>['calls']['setTags']) => {
          const apply = (call: Call): Call => (call.id === id ? { ...call, tagIds } : call);

          queryClient.setQueriesData<InfiniteData<Outputs['list']>>(
            { queryKey: orpc.calls.list.key({ type: 'infinite' }) },
            (data) =>
              data && {
                ...data,
                pages: data.pages.map((page) => ({ ...page, calls: page.calls.map(apply) })),
              },
          );
          queryClient.setQueryData(
            orpc.calls.get.queryKey({ input: { id } }),
            (call) => call && apply(call),
          );
        },
      ),
    }),
  );

/** Asks the PBX for the call's recording again. */
export const useFetchRecording = () =>
  useMutation(orpc.calls.fetchRecording.mutationOptions(useChange(...CALL_KEYS)));

/** Picks which of the customers sharing the number the call is with. */
export const useSetCallCustomer = () =>
  useMutation(
    orpc.calls.setCustomer.mutationOptions(useChange(...CALL_KEYS, orpc.conversations.key())),
  );

/** The queues of the PBXs the member answers, with the day's counters. */
export const useQueues = () => {
  useCallsSignal();

  return useQuery(orpc.calls.queues.list.queryOptions({ input: {} }));
};

/** One queue with its live board. */
export const useQueue = (id: string) => {
  useCallsSignal();

  return useQuery(orpc.calls.queues.get.queryOptions({ input: { id } }));
};

/** One empty list while the extensions load, so effects that read them don't rerun each render. */
const NO_AGENTS: never[] = [];

/** The member's extensions, and pausing or resuming them in their PBX's queues. */
export const useAgents = () => {
  useCallsSignal();
  const mine = useQuery(orpc.calls.agents.mine.queryOptions({ input: {} }));

  const setStatus = useMutation(
    orpc.calls.agents.setStatus.mutationOptions(useChange(...CALL_KEYS)),
  );

  return { agents: mine.data ?? NO_AGENTS, setStatus };
};

const pad = (value: number) => String(value).padStart(2, '0');

/** Seconds as `m:ss`, or `h:mm:ss` from an hour up; nothing for a call still going. */
export const durationText = (seconds: number | null) => {
  if (seconds === null) return '';

  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = pad(whole % 60);

  return hours > 0 ? `${hours}:${pad(minutes)}:${rest}` : `${minutes}:${rest}`;
};

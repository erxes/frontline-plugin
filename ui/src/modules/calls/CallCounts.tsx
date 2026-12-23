import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { useCan } from '~/shared/permissions.ts';
import { Count } from '@/inbox/navLinks.tsx';
import { useCallsSignal } from './queries.ts';

/** The count at the end of each Calls link in the sidebar. */
export type CallCountBadges = Record<'history' | 'callbacks' | 'queues', ReactNode>;

/**
 * The sidebar's Calls counts: the calls of the member's channels, the callers to call back and the
 * queues of the PBXs they answer. A call that comes in or changes counts again. A member who
 * may not see calls asks for none.
 */
export const CallCounts = ({ children }: { children: (counts: CallCountBadges) => ReactNode }) => {
  const { t } = useTranslation('frontline');

  const enabled = useCan()('callView');

  useCallsSignal();

  const calls = useQuery({
    ...orpc.calls.list.queryOptions({ input: { limit: 1 } }),
    enabled,
  }).data?.totalCount;

  const callbacks = useQuery({
    ...orpc.calls.callbacks.list.queryOptions({ input: { limit: 1 } }),
    enabled,
  }).data?.totalCount;

  const queues = useQuery({ ...orpc.calls.queues.list.queryOptions({ input: {} }), enabled }).data
    ?.length;

  return children({
    history: (
      <Count count={calls ?? 0} label={t('calls-count', '{{count}} calls', { count: calls })} />
    ),
    callbacks: (
      <Count
        count={callbacks ?? 0}
        label={t('callbacks-count', '{{count}} to call back', { count: callbacks })}
      />
    ),
    queues: (
      <Count count={queues ?? 0} label={t('queues-count', '{{count}} queues', { count: queues })} />
    ),
  });
};

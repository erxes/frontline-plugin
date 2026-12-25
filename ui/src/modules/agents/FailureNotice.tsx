import { IconAlertTriangle } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Alert, buttonVariants, RelativeDateDisplay } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { conversationPath } from '~/plugin.ts';
import { useCan } from '~/shared/permissions.ts';
import { type Agent, useAnswerable } from './queries.ts';

/**
 * The agent's latest run in the newest conversation of the integrations it answers, when it
 * failed and nobody changed the agent since. Undefined otherwise, and for a member who can't
 * read the inbox.
 */
export const useLastFailure = (agent: Agent) => {
  const can = useCan();
  const answered = (useAnswerable().data ?? []).filter((row) => row.agentId === agent.id);

  const filter = {
    match: 'all',
    rules: [
      { path: 'subject.status', op: 'in', value: ['new', 'open', 'resolved'] },
      { path: 'subject.integrationId', op: 'in', value: answered.map(({ id }) => id) },
    ],
  };

  const newest = useQuery(
    orpc.conversations.list.queryOptions({
      input: { filter: JSON.stringify(filter), limit: 1 },
      enabled: answered.length > 0 && can('inboxView') && can('inboxAll'),
      retry: false,
      throwOnError: false,
    }),
  ).data?.conversations[0]?.id;

  const run = useQuery(
    orpc.conversations.agentRuns.queryOptions({
      input: { id: newest ?? '' },
      enabled: newest !== undefined,
      retry: false,
      throwOnError: false,
    }),
  ).data?.runs[0];

  if (!newest || run?.status !== 'failed' || new Date(run.at) < agent.updatedAt) return undefined;

  return { conversationId: newest, at: run.at, reason: run.failure };
};

/** Says the agent's latest run gave no answer, when and why, with the conversation it was in. */
export const FailureNotice = ({ agent }: { agent: Agent }) => {
  const { t } = useTranslation('frontline');
  const failure = useLastFailure(agent);

  if (!failure) return null;

  return (
    <Alert variant="warning">
      <IconAlertTriangle />
      <Alert.Title>
        {t('agent-last-failed', 'The agent gave no answer in its newest conversation')}
      </Alert.Title>
      <Alert.Description>
        <RelativeDateDisplay value={failure.at}>
          <RelativeDateDisplay.Value value={failure.at} />
        </RelativeDateDisplay>
        {failure.reason && <p className="wrap-anywhere">{failure.reason}</p>}
        <Link
          to={conversationPath(failure.conversationId)}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          {t('open-conversation', 'Open conversation')}
        </Link>
      </Alert.Description>
    </Alert>
  );
};

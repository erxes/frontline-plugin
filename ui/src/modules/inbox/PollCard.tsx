import { Badge, useFormat } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { VoteShare } from '~/shared/VoteShare.tsx';
import type { Message } from './queries.ts';

type Poll = Extract<Message['blocks'][number], { kind: 'poll' }>;

/**
 * A poll the customer or the team posted, under its question, which is the message's text: each answer with
 * its votes, and whether voting is still open.
 */
export const PollCard = ({ poll }: { poll: Poll }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  // When the thread drew it, read once; the provider's own close arrives as a change.
  const [now] = useState(() => new Date());
  const endsAt = poll.endsAt ? new Date(poll.endsAt) : null;
  const closed = poll.closed || (endsAt !== null && endsAt <= now);
  const total = poll.answers.reduce((sum, answer) => sum + answer.votes, 0);

  return (
    <section
      aria-label={t('poll', 'Poll')}
      className="flex w-72 max-w-full flex-col gap-3 rounded-lg border bg-background p-3 text-sm"
    >
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        {poll.multiple
          ? t('poll-multiple', 'Several answers allowed')
          : t('poll-single', 'One answer each')}
        <Badge variant={closed ? 'muted' : 'default'} size="sm">
          {closed ? t('poll-closed', 'Closed') : t('poll-open', 'Open')}
        </Badge>
      </div>
      {poll.answers.map((answer) => (
        <VoteShare
          key={answer.id}
          label={[answer.emoji, answer.text].filter(Boolean).join(' ')}
          votes={answer.votes}
          total={total}
        />
      ))}
      <div className="flex justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {t('survey-vote-count', {
            defaultValue_one: '{{count}} vote',
            defaultValue_other: '{{count}} votes',
            count: total,
          })}
        </span>
        {!closed && endsAt && (
          <time dateTime={endsAt.toISOString()}>
            {t('poll-ends', 'Ends {{date}}', { date: format.dateTime(endsAt) })}
          </time>
        )}
      </div>
    </section>
  );
};

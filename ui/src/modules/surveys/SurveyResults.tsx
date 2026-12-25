import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import type { Survey } from './useSurveys.ts';

/** An option's share of the voters, with the track drawn before the first vote too. */
const VoteBar = ({ label, votes, voters }: { label: string; votes: number; voters: number }) => (
  <progress
    aria-label={label}
    className="h-2 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
    value={voters ? votes : 0}
    max={voters || 1}
  />
);

/** How many voted, and each option's share, question by question. */
export const SurveyResults = ({ survey }: { survey: Survey }) => {
  const { t } = useTranslation('frontline');
  const results = useQuery(orpc.surveys.results.queryOptions({ input: { id: survey.id } }));
  const voters = results.data?.voterCount ?? 0;

  if (results.error)
    return (
      <p role="alert" className="text-sm text-destructive-text">
        {results.error.message}
      </p>
    );

  if (results.isPending) return <p>{t('loading', 'Loading')}</p>;

  return (
    <div className="flex flex-col gap-3">
      <div className="text-sm">
        <p className="font-medium">
          {t('survey-voter-count', {
            defaultValue_one: '{{count}} voter',
            defaultValue_other: '{{count}} voters',
            count: voters,
          })}
        </p>
        {!voters && (
          <p className="text-muted-foreground">
            {survey.status === 'active' && !survey.sentCount
              ? t(
                  'survey-send-hint',
                  'Open a web chat in this channel and choose Send survey to collect votes.',
                )
              : t('survey-no-votes', 'No votes yet')}
          </p>
        )}
      </div>
      {survey.steps.map((step) => (
        <section key={step.id} className="flex flex-col gap-2 rounded-lg border bg-background p-4">
          <h3 className="text-sm font-medium wrap-anywhere">{step.question}</h3>
          {step.allowMultiselect && (
            <p className="text-xs text-muted-foreground">
              {t(
                'survey-multiple-hint',
                'More than one answer is allowed, so shares can add up past 100%.',
              )}
            </p>
          )}
          {step.options.map((option) => {
            const votes = results.data?.options[option.id] ?? 0;
            const percent = voters ? Math.round((votes / voters) * 100) : 0;

            return (
              <div key={option.id} className="flex flex-col gap-1 text-xs">
                <span className="flex justify-between gap-2">
                  <span className="wrap-anywhere">{option.text}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {t('survey-option-votes', '{{votes}} · {{percent}}%', { votes, percent })}
                  </span>
                </span>
                <VoteBar label={option.text} votes={votes} voters={voters} />
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
};

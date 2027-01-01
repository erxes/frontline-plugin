import { useTranslation } from 'react-i18next';

/** An answer with its votes and share of `total`, over a bar drawn before the first vote too. */
export const VoteShare = ({
  label,
  votes,
  total,
}: {
  label: string;
  votes: number;
  total: number;
}) => {
  const { t } = useTranslation('frontline');
  const percent = total ? Math.round((votes / total) * 100) : 0;

  return (
    <div className="flex flex-col gap-1 text-xs">
      <span className="flex justify-between gap-2">
        <span className="wrap-anywhere">{label}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {t('survey-option-votes', '{{votes}} · {{percent}}%', { votes, percent })}
        </span>
      </span>
      <progress
        aria-label={label}
        className="h-2 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
        value={total ? votes : 0}
        max={total || 1}
      />
    </div>
  );
};

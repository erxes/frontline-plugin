import { IconChartBar } from '@tabler/icons-react';
import { Button, Checkbox, Label, Select, StringArrayInput } from 'erxes-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Sending } from './changes.ts';

type Poll = NonNullable<Sending['poll']>;

const NEW: Poll = { answers: [], multiple: false, hours: 24 };

/** The poll the reply carries, if the member started one, and what it still needs. */
export const usePollReply = (
  enabled: boolean,
  attachments: Sending['attachments'],
  text: string,
) => {
  const { t } = useTranslation('frontline');
  const [poll, setPoll] = useState<Poll>();

  const incomplete =
    !text ||
    text.length > 300 ||
    Boolean(attachments?.length) ||
    !poll ||
    poll.answers.length < 2 ||
    poll.answers.length > 10 ||
    poll.answers.some((answer) => answer.length > 55);

  return {
    enabled,
    poll: enabled ? poll : undefined,
    setPoll,
    error:
      enabled && poll && incomplete
        ? t(
            'poll-hint',
            'Write the question as the message, up to 300 characters and without files. Add 2 to 10 answers, up to 55 characters each.',
          )
        : undefined,
  };
};

/** How long voting lasts. */
const Duration = ({
  hours,
  onChange,
}: {
  hours: Poll['hours'];
  onChange: (hours: Poll['hours']) => void;
}) => {
  const { t } = useTranslation('frontline');

  const items = [
    { value: '1', hours: 1, label: t('poll-1h', '1 hour') },
    { value: '4', hours: 4, label: t('poll-4h', '4 hours') },
    { value: '8', hours: 8, label: t('poll-8h', '8 hours') },
    { value: '24', hours: 24, label: t('poll-24h', '24 hours') },
    { value: '72', hours: 72, label: t('poll-3d', '3 days') },
    { value: '168', hours: 168, label: t('poll-1w', '1 week') },
  ] as const;

  return (
    <Select
      value={String(hours ?? NEW.hours)}
      onValueChange={(next) => onChange(items.find(({ value }) => value === next)?.hours)}
    >
      <Select.Trigger className="w-32" aria-label={t('poll-duration', 'Voting lasts')}>
        <Select.Value />
      </Select.Trigger>
      <Select.Content>
        {items.map(({ value, label }) => (
          <Select.Item key={value} value={value}>
            {label}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
};

/** In a Discord reply, turns the message into a poll's question, with its answers over the editor. */
export const PollComposer = ({ reply }: { reply: ReturnType<typeof usePollReply> }) => {
  const { t } = useTranslation('frontline');
  const id = useId();
  const { poll, setPoll, error } = reply;

  return (
    <div className="flex flex-col gap-1 px-3 py-1">
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="self-start"
        aria-pressed={Boolean(poll)}
        onClick={() => setPoll(poll ? undefined : NEW)}
      >
        <IconChartBar />
        {t('poll', 'Poll')}
      </Button>
      {poll && (
        <>
          <label className="sr-only" htmlFor={`${id}-answers`}>
            {t('poll-answers', 'Answers')}
          </label>
          <StringArrayInput
            id={`${id}-answers`}
            value={poll.answers}
            onValueChange={(answers) => setPoll({ ...poll, answers })}
            placeholder={t('poll-answer', 'Type an answer and press Enter')}
          />
          <div className="flex items-center gap-4">
            <Duration hours={poll.hours} onChange={(hours) => setPoll({ ...poll, hours })} />
            <div className="flex items-center gap-2">
              <Checkbox
                id={`${id}-multiple`}
                checked={poll.multiple}
                onCheckedChange={(multiple) => setPoll({ ...poll, multiple })}
              />
              <Label htmlFor={`${id}-multiple`}>
                {t('poll-multiple', 'Several answers allowed')}
              </Label>
            </div>
          </div>
        </>
      )}
      {error && <output className="text-xs text-muted-foreground">{error}</output>}
    </div>
  );
};

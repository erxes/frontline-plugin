import { useMutation } from '@tanstack/react-query';
import { Form, Input, toast } from 'erxes-ui';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { ChannelSelect } from '~/shared/ChannelSelect.tsx';
import { SaveBar, SettingField, SettingsCard } from '~/shared/Settings.tsx';
import { type Survey, useSurveyChange } from './useSurveys.ts';

/** The longest a survey stays open once sent, as the API allows: 32 days. */
const MAX_HOURS = 768;

/** What the page's form edits; hours are typed, and none or 0 means no limit. */
type Values = { title: string; channelId: string; hours: string };

const valuesOf = (survey: Pick<Survey, 'title' | 'channelId' | 'durationHours'>): Values => ({
  title: survey.title,
  channelId: survey.channelId,
  hours: survey.durationHours ? String(survey.durationHours) : '',
});

/** Why a reviewer rejected the survey, while it stays rejected. */
const Rejection = ({ reason }: { reason: string }) => {
  const { t } = useTranslation('frontline');

  return (
    <SettingsCard
      title={t('survey-rejection-reason', 'Why rejected')}
      description={t('survey-rejection-description', 'What the reviewer said about it.')}
    >
      <p className="text-sm sm:col-span-2">{reason}</p>
    </SettingsCard>
  );
};

/** What the team calls the survey, where it lives, and how long voting stays open once sent. */
const GeneralCard = () => {
  const { t } = useTranslation('frontline');

  return (
    <SettingsCard
      title={t('survey', 'Survey')}
      description={t(
        'survey-general-description',
        'Its title and channel, and how long voting stays open once it is sent.',
      )}
    >
      <SettingField<Values, 'title'>
        name="title"
        label={t('title', 'Title')}
        required
        rules={{
          validate: (title) => Boolean(title.trim()) || t('title-required', 'Enter a title'),
        }}
      >
        {(field) => <Input {...field} maxLength={200} />}
      </SettingField>
      <SettingField<Values, 'channelId'> name="channelId" label={t('channel', 'Channel')} bare>
        {(field) => <ChannelSelect value={field.value} onChange={field.onChange} />}
      </SettingField>
      {/* No min or max on the input: the browser would refuse the form before the rule names the range. */}
      <SettingField<Values, 'hours'>
        name="hours"
        label={t('survey-duration-hours', 'Open for (hours)')}
        hint={t('survey-duration-hint', 'Leave it empty to keep voting open.')}
        rules={{
          validate: (hours) => {
            const duration = Number(hours);

            return (
              (Number.isInteger(duration) && duration >= 0 && duration <= MAX_HOURS) ||
              t('survey-duration-range', 'Up to {{max}} whole hours', { max: MAX_HOURS })
            );
          },
        }}
      >
        {(field) => <Input {...field} type="number" inputMode="numeric" />}
      </SettingField>
    </SettingsCard>
  );
};

/**
 * The survey's settings in one form with one Save: what the team calls it, its channel, and how
 * long voting stays open once it is sent. Members who can't manage it read them.
 */
export const SurveySettings = ({ survey }: { survey: Survey }) => {
  const { t } = useTranslation('frontline');
  const change = useSurveyChange();
  const values = useForm({ defaultValues: valuesOf(survey) });

  const update = useMutation(
    orpc.surveys.update.mutationOptions({
      ...change,
      onSuccess: (saved) => {
        values.reset(valuesOf(saved));
        change.onSuccess();
        toast({ title: t('survey-saved', 'Survey saved') });
      },
    }),
  );

  const save = values.handleSubmit(({ title, channelId, hours }) => {
    const duration = Number(hours);

    update.mutate({
      id: survey.id,
      title: title.trim(),
      channelId,
      durationHours: duration > 0 ? duration : null,
    });
  });

  return (
    <Form {...values}>
      <form onSubmit={(event) => void save(event)} className="flex flex-col gap-4">
        {survey.status === 'rejected' && survey.rejectionReason && (
          <Rejection reason={survey.rejectionReason} />
        )}
        <fieldset disabled={!survey.canManage} className="contents">
          <GeneralCard />
        </fieldset>
        {survey.canManage && (
          <SaveBar
            dirty={values.formState.isDirty}
            saving={update.isPending}
            onDiscard={() => values.reset()}
          />
        )}
      </form>
    </Form>
  );
};

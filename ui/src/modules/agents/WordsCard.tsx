import { Input, Textarea } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { SettingField } from '~/shared/Settings.tsx';
import type { AgentFields } from './queries.ts';

/** The longest instructions the API takes (`api/src/modules/agents/agents.ts`). */
const INSTRUCTIONS_MAX = 12_000;

/** What the agent is called and what it is told. */
export const WordsCard = () => {
  const { t } = useTranslation('frontline');

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-background p-5">
      <SettingField<AgentFields, 'name'>
        name="name"
        label={t('name', 'Name')}
        required
        rules={{ validate: (name) => Boolean(name.trim()) || t('name-required', 'Enter a name') }}
      >
        {(field) => (
          <Input
            {...field}
            maxLength={100}
            placeholder={t('agent-name-placeholder', 'Shop assistant')}
          />
        )}
      </SettingField>
      <SettingField<AgentFields, 'instructions'>
        name="instructions"
        label={t('agent-instructions', 'Instructions')}
        required
        rules={{
          validate: (text) =>
            Boolean(text.trim()) || t('agent-instructions-required', 'Tell it how to answer'),
        }}
      >
        {(field) => (
          <Textarea
            {...field}
            rows={10}
            maxLength={INSTRUCTIONS_MAX}
            placeholder={t(
              'agent-instructions-placeholder',
              'Answer short and friendly. Hand off when the customer asks for a refund.',
            )}
          />
        )}
      </SettingField>
    </section>
  );
};

import { IconCalendarPlus, IconHash, IconPlug, IconTextCaption } from '@tabler/icons-react';
import { memberQueries } from '@erxes/core-contract/client';
import { ConditionsEditor, type TConditionGroup, type TListFilterField } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useIntegrations } from '@/inbox/queries.ts';
import { useChannelField } from '~/shared/channelField.ts';

/** What the list of posts narrows by. The API applies them (`api/src/modules/reports/metaPosts.ts`). */
const usePostFields = (): TListFilterField[] => {
  const { t } = useTranslation('frontline');
  const channelField = useChannelField();

  const pages = (useIntegrations().data ?? []).filter(
    ({ isActive, kind }) => isActive && ['facebook', 'instagram'].includes(kind),
  );

  return [
    {
      path: 'subject.content',
      label: t('meta-post-text', 'Post text'),
      type: 'text',
      icon: IconTextCaption,
    },
    { path: 'subject.id', label: t('meta-post-id', 'Post ID'), type: 'text', icon: IconHash },
    {
      path: 'subject.integrationId',
      label: t('integration', 'Integration'),
      type: 'select',
      icon: IconPlug,
      options: pages.map(({ id, name }) => ({ value: id, label: name })),
    },
    ...channelField,
    {
      path: 'subject.createdAt',
      label: t('meta-posted', 'Posted'),
      type: 'date',
      icon: IconCalendarPlus,
    },
  ];
};

/** The editor of the filter of a card that lists posts. */
export const PostConditions = ({
  value,
  onChange,
}: {
  value: TConditionGroup | null;
  onChange: (next: TConditionGroup | null) => void;
}) => (
  <ConditionsEditor
    value={value ?? undefined}
    onChange={(next) => onChange(next?.rules.length ? next : null)}
    fields={usePostFields()}
    members={memberQueries}
  />
);

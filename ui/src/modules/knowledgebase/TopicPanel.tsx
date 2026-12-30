import {
  IconAlignLeft,
  IconArticle,
  IconCode,
  IconDots,
  IconFolders,
  IconSettings,
  IconTrash,
} from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import {
  Button,
  PanelField,
  PanelSection,
  Skeleton,
  TextField,
  type TRecordSlotProps,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import {
  PanelSkeleton,
  PageLink,
  ReadOnly,
  PanelError,
  TitleField,
  RecordMeta,
} from '~/shared/Panel.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import { useDeleteTopics } from './useKbDeletes.ts';
import { type Topic, topicPath, useKbAccess, useKbChange, useTopic } from './useKnowledgeBase.ts';

const useEditTopic = (id: string) => {
  const update = useMutation(orpc.knowledgebase.topics.update.mutationOptions(useKbChange()));

  return (fields: { title?: string; description?: string; code?: string }) =>
    update.mutate({ id, ...fields });
};

/** The topic's title, renamed in place by topic managers. */
export const TopicTitle = ({ contentId }: TRecordSlotProps) => {
  const topic = useTopic(contentId);
  const can = useKbAccess();
  const edit = useEditTopic(contentId);

  if (topic.isPending) return <Skeleton className="h-5 w-40" />;

  if (topic.isError) return topic.error.message;

  return (
    <TitleField
      scope={`frontline-kb-topic.${contentId}.title`}
      value={topic.data.title}
      canEdit={can.topics}
      onSave={(title) => edit({ title })}
    />
  );
};

/** The header's menu, for topic managers: delete it with its categories and articles. */
export const TopicActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const can = useKbAccess();
  const { deleteTopics } = useDeleteTopics();

  if (!can.topics) return null;

  return (
    <ActionsMenu
      trigger={
        <Button variant="ghost" size="icon" aria-label={t('kb-topic-menu', 'Topic actions')}>
          <IconDots />
        </Button>
      }
      actions={[
        {
          value: 'delete',
          icon: <IconTrash />,
          label: t('delete', 'Delete'),
          onSelect: () => void deleteTopics([contentId]),
        },
      ]}
    />
  );
};

/** The topic's description and code, edited in place by topic managers. */
const TopicFields = ({ topic }: { topic: Topic }) => {
  const { t } = useTranslation('frontline');
  const can = useKbAccess();
  const edit = useEditTopic(topic.id);
  const scope = `frontline-kb-topic.${topic.id}`;

  return (
    <PanelSection title={t('general', 'General')}>
      <ReadOnly when={!can.topics}>
        <PanelField
          icon={IconAlignLeft}
          label={t('description', 'Description')}
          empty={!topic.description}
        >
          <TextField
            scope={`${scope}.description`}
            value={topic.description ?? ''}
            placeholder={t('add-description', 'Add a description')}
            onSave={(description) => edit({ description })}
          />
        </PanelField>
        <PanelField icon={IconCode} label={t('kb-code', 'Code')} empty={!topic.code}>
          <TextField
            scope={`${scope}.code`}
            value={topic.code ?? ''}
            placeholder={t('kb-code', 'Code')}
            onSave={(code) => edit({ code })}
          />
        </PanelField>
      </ReadOnly>
    </PanelSection>
  );
};

/** The topic's articles, categories and help center settings, each a page of its own. */
const TopicPages = ({ topic }: { topic: Topic }) => {
  const { t } = useTranslation('frontline');

  return (
    <PanelSection title={t('kb-topic-pages', 'Topic pages')}>
      <PanelField icon={IconArticle} label={t('articles', 'Articles')} cell={false}>
        <PageLink
          to={topicPath(topic.id, 'articles')}
          label={t('kb-manage-articles', 'Manage articles')}
          count={topic.articleCount}
        />
      </PanelField>
      <PanelField icon={IconFolders} label={t('kb-categories', 'Categories')} cell={false}>
        <PageLink
          to={topicPath(topic.id, 'categories')}
          label={t('kb-manage-categories', 'Manage categories')}
          count={topic.categoryCount}
        />
      </PanelField>
      <PanelField icon={IconSettings} label={t('settings', 'Settings')} cell={false}>
        <PageLink
          to={topicPath(topic.id, 'settings')}
          label={t('kb-help-center-settings', 'Help center settings')}
        />
      </PanelField>
    </PanelSection>
  );
};

/** The Detail tab: links to the topic's articles, categories and settings, then its fields. */
export const TopicDetail = ({ contentId }: TRecordSlotProps) => {
  const topic = useTopic(contentId);

  if (topic.isPending) return <PanelSkeleton />;

  if (topic.isError) return <PanelError>{topic.error.message}</PanelError>;

  return (
    <>
      <TopicPages topic={topic.data} />
      <TopicFields topic={topic.data} />
      <RecordMeta createdBy={topic.data.createdBy} createdAt={topic.data.createdAt} />
    </>
  );
};

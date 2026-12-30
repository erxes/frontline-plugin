import {
  IconDots,
  IconEye,
  IconFolder,
  IconNotes,
  IconWorldUpload,
  IconLock,
} from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import {
  Button,
  PanelDescriptionEditor,
  PanelField,
  PanelSection,
  Skeleton,
  TextField,
  type TRecordSlotProps,
  useFormat,
  Badge,
  RecordFacts,
  RecordNextStep,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import {
  InfoRow,
  PanelSkeleton,
  ReadOnly,
  PanelError,
  TitleField,
  RecordMeta,
} from '~/shared/Panel.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import { useArticleActions, StatusPicker } from './ArticleCells.tsx';
import { type ArticleEdit, Media, Publishing } from './ArticleOptions.tsx';
import { CategorySelect, TopicLink, CategoryLink } from './CategoryTree.tsx';
import { type ArticleDetail, useArticle, useKbAccess, useKbChange } from './useKnowledgeBase.ts';

/** Saves one change to the article at a time, refetching the lists after it. */
export const useEditArticle = (article: ArticleDetail) => {
  const update = useMutation(orpc.knowledgebase.articles.update.mutationOptions(useKbChange()));

  return (fields: ArticleEdit) => update.mutate({ id: article.id, ...fields });
};

/** The article's title, renamed in place by article managers. */
export const ArticleTitleSlot = ({ contentId }: TRecordSlotProps) => {
  const article = useArticle(contentId);

  if (article.isPending) return <Skeleton className="h-5 w-40" />;

  if (article.isError) return article.error.message;

  return <TitleText article={article.data} />;
};

const TitleText = ({ article }: { article: ArticleDetail }) => {
  const can = useKbAccess();
  const edit = useEditArticle(article);

  return (
    <TitleField
      scope={`frontline-kb-article.${article.id}.title`}
      value={article.title}
      canEdit={can.articles}
      onSave={(title) => edit({ title })}
    />
  );
};

/** Under the title: its status, whether only the team reads it, and where it is filed. */
export const ArticleSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { data: article } = useArticle(contentId);

  if (!article) return null;

  return (
    <>
      <span className="flex">
        <StatusPicker article={article} />
      </span>
      {article.isPrivate && (
        <Badge variant="secondary">
          <IconLock />
          {t('kb-is-private', 'Private')}
        </Badge>
      )}
      <TopicLink id={article.topicId} />
      <CategoryLink topicId={article.topicId} id={article.categoryId} />
    </>
  );
};

/** What readers see of an article that isn't live, and publishing it. */
const PublishStep = ({ article }: { article: ArticleDetail }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const can = useKbAccess();
  const edit = useEditArticle(article);

  if (article.status === 'publish' || !can.articles) return null;

  return (
    <RecordNextStep
      text={
        article.scheduledAt && article.status === 'scheduled'
          ? t('kb-goes-live-at', 'Goes live {{date}}', {
              date: format.dateTime(article.scheduledAt),
            })
          : t('kb-not-live', 'Readers cannot see it')
      }
    >
      <Button size="lg" onClick={() => edit({ status: 'publish' })}>
        {article.status === 'scheduled'
          ? t('kb-publish-now', 'Publish now')
          : t('kb-publish', 'Publish')}
      </Button>
    </RecordNextStep>
  );
};

/** How a live article does, or what keeps one from going live. */
export const ArticleSummary = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const { data: article } = useArticle(contentId);

  if (!article) return null;

  return (
    <>
      {article.publishedAt && (
        <RecordFacts
          facts={[
            { label: t('kb-views', 'Views'), value: format.number(article.viewCount) },
            {
              label: t('kb-published-at', 'Published at'),
              value: format.date(article.publishedAt),
            },
          ]}
        />
      )}
      <PublishStep article={article} />
    </>
  );
};

export const ArticleMenu = ({ article }: { article: ArticleDetail }) => {
  const { t } = useTranslation('frontline');
  const actions = useArticleActions(article);

  if (actions.length === 0) return null;

  return (
    <ActionsMenu
      trigger={
        <Button variant="ghost" size="icon" aria-label={t('kb-article-menu', 'Article actions')}>
          <IconDots />
        </Button>
      }
      actions={actions}
    />
  );
};

/** The header's menu, for article managers: copy or delete it. */
export const ArticleActions = ({ contentId }: TRecordSlotProps) => {
  const article = useArticle(contentId).data;

  return article ? <ArticleMenu article={article} /> : null;
};

/** The article's summary and category. */
const General = ({ article }: { article: ArticleDetail }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditArticle(article);

  return (
    <PanelSection title={t('general', 'General')}>
      <PanelField icon={IconNotes} label={t('kb-summary', 'Summary')} empty={!article.summary}>
        <TextField
          scope={`frontline-kb-article.${article.id}.summary`}
          value={article.summary ?? ''}
          placeholder={t('kb-summary', 'Summary')}
          onSave={(summary) => edit({ summary })}
        />
      </PanelField>
      <PanelField icon={IconFolder} label={t('kb-category', 'Category')} cell={false}>
        <CategorySelect
          topicId={article.topicId}
          value={article.categoryId}
          onChange={(categoryId) => edit({ categoryId })}
          label={t('kb-category', 'Category')}
          variant="field"
        />
      </PanelField>
    </PanelSection>
  );
};

/** Who wrote it, when it changed and went live, and how often it was read. */
export const History = ({ article }: { article: ArticleDetail }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  return (
    <RecordMeta
      createdBy={article.createdBy}
      createdAt={article.createdAt}
      updatedAt={article.updatedAt}
    >
      <InfoRow icon={IconEye} label={t('kb-views', 'Views')}>
        {article.viewCount}
      </InfoRow>
      {article.publishedAt && (
        <InfoRow icon={IconWorldUpload} label={t('kb-published-at', 'Published at')}>
          {format.dateTime(article.publishedAt)}
        </InfoRow>
      )}
    </RecordMeta>
  );
};

/** The article's fields, each saved as soon as it changes. */
const ArticleFields = ({ article }: { article: ArticleDetail }) => {
  const can = useKbAccess();
  const edit = useEditArticle(article);

  return (
    <>
      <ReadOnly when={!can.articles}>
        <General article={article} />
        <Publishing article={article} edit={edit} />
        <Media article={article} edit={edit} />
      </ReadOnly>
      <History article={article} />
    </>
  );
};

/** The Detail tab: the article's fields, publishing, files and history. */
export const ArticleDetailSlot = ({ contentId }: TRecordSlotProps) => {
  const article = useArticle(contentId);

  if (article.isPending) return <PanelSkeleton />;

  if (article.isError) return <PanelError>{article.error.message}</PanelError>;

  return <ArticleFields article={article.data} />;
};

const ContentEditor = ({ article }: { article: ArticleDetail }) => {
  const can = useKbAccess();
  const edit = useEditArticle(article);

  return (
    <PanelDescriptionEditor
      value={article.content}
      scope={`frontline-kb-article.${article.id}.content`}
      readonly={!can.articles}
      isHTML
      onSave={(content) => edit({ content })}
    />
  );
};

/** The Content tab: the article's body, rich text saved when the editor loses focus. */
export const ArticleContent = ({ contentId }: TRecordSlotProps) => {
  const article = useArticle(contentId);

  if (article.isPending) return <PanelSkeleton />;

  if (article.isError) return <PanelError>{article.error.message}</PanelError>;

  return <ContentEditor key={article.data.id} article={article.data} />;
};

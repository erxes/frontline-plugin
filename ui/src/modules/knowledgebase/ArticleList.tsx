import { IconDots } from '@tabler/icons-react';
import { Button, RecordList, type RecordListGroup } from 'erxes-ui';
import { RowDate } from '~/shared/List.tsx';
import { useTranslation } from 'react-i18next';
import { ActionsMenu } from '~/shared/Records.tsx';
import {
  ArticleTitle,
  CategoryPicker,
  StatusIcon,
  StatusRowPicker,
  useArticleActions,
} from './ArticleCells.tsx';
import { ARTICLE_STATUSES, type Article, useStatusNames } from './useKnowledgeBase.ts';
import { MemberLine } from '~/shared/Person.tsx';

const RowMenu = ({ article }: { article: Article }) => {
  const { t } = useTranslation('frontline');
  const actions = useArticleActions(article);

  if (actions.length === 0) return null;

  return (
    <ActionsMenu
      trigger={
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('kb-article-actions', 'Actions for {{title}}', { title: article.title })}
        >
          <IconDots />
        </Button>
      }
      actions={actions}
    />
  );
};

/** One article: its status, title, category, author, when it last changed, and its menu. */
const ArticleRow = ({ article, topicId }: { article: Article; topicId: string }) => (
  <div className="@container flex min-w-0 flex-1 items-center gap-2 text-xs">
    <StatusRowPicker article={article} />
    <span className="flex min-w-0 flex-1">
      <ArticleTitle article={article} />
    </span>
    <span className="w-1/3 max-w-44 min-w-0">
      <CategoryPicker article={article} topicId={topicId} />
    </span>
    <span className="hidden w-36 shrink-0 @3xl:block">
      <MemberLine id={article.createdBy} />
    </span>
    <span className="hidden @xl:block">
      <RowDate date={article.updatedAt} />
    </span>
    <RowMenu article={article} />
  </div>
);

/**
 * The articles grouped by status, draft to archived, each group under a header that folds it
 * away. Inside `RecordList.Provider`, whose selection the bulk bar reads.
 */
export const ArticleList = ({ articles, topicId }: { articles: Article[]; topicId: string }) => {
  const statuses = useStatusNames();
  const byStatus = Map.groupBy(articles, (article) => article.status);

  const groups: RecordListGroup<Article>[] = ARTICLE_STATUSES.flatMap((status) => {
    const rows = byStatus.get(status) ?? [];

    return rows.length === 0
      ? []
      : [{ id: status, label: statuses[status], icon: <StatusIcon status={status} />, rows }];
  });

  return (
    <RecordList
      className="[&_[data-record-row]]:h-auto [&_[data-record-row]]:min-h-11"
      groups={groups}
      rowId={(article) => article.id}
      rowLabel={(article) => article.title}
      renderRow={(article) => <ArticleRow article={article} topicId={topicId} />}
    />
  );
};

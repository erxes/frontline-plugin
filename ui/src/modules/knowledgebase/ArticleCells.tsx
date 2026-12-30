import {
  type Icon,
  IconArchive,
  IconCircleCheck,
  IconCircleDashed,
  IconClock,
  IconCopy,
  IconTrash,
} from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Badge, buttonVariants, Select, toast } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { RowPicker } from '~/shared/Pickers.tsx';
import type { RowAction } from '~/shared/Records.tsx';
import { CategoryLabel, CategorySelect } from './CategoryTree.tsx';
import { useDeleteArticles } from './useKbDeletes.ts';
import {
  ARTICLE_STATUSES,
  type ArticleStatus,
  useCategories,
  useKbAccess,
  useKbChange,
  useStatusNames,
  articlePath,
} from './useKnowledgeBase.ts';

/** What a row and the panel show of an article: enough to name it, file it and move it. */
type ArticleRef = { id: string; title: string; status: ArticleStatus; categoryId: string };

const badges = {
  draft: 'secondary',
  scheduled: 'info',
  publish: 'success',
  archived: 'muted',
} as const satisfies Record<ArticleStatus, string>;

const icons = {
  draft: IconCircleDashed,
  scheduled: IconClock,
  publish: IconCircleCheck,
  archived: IconArchive,
} as const satisfies Record<ArticleStatus, Icon>;

const tones = {
  draft: 'text-muted-foreground',
  scheduled: 'text-info-text',
  publish: 'text-success-text',
  archived: 'text-muted-foreground',
} as const satisfies Record<ArticleStatus, string>;

/** The status as its icon, for a list row and its group. */
export const StatusIcon = ({ status }: { status: ArticleStatus }) => {
  const StatusGlyph = icons[status];

  return <StatusGlyph aria-hidden className={`size-4 shrink-0 ${tones[status]}`} />;
};

/** The status as a badge. */
const StatusBadge = ({ status }: { status: ArticleStatus }) => (
  <Badge variant={badges[status]}>{useStatusNames()[status]}</Badge>
);

/** Copy and delete, for article managers. */
export const useArticleActions = (article: ArticleRef): RowAction[] => {
  const { t } = useTranslation('frontline');
  const can = useKbAccess();
  const change = useKbChange();
  const { deleteArticles } = useDeleteArticles();

  const duplicate = useMutation(
    orpc.knowledgebase.articles.duplicate.mutationOptions({
      ...change,
      onSuccess: () => {
        change.onSuccess();
        toast({ title: t('kb-article-duplicated', 'Article duplicated') });
      },
    }),
  );

  if (!can.articles) return [];

  return [
    {
      value: 'duplicate',
      icon: <IconCopy />,
      label: t('kb-duplicate', 'Duplicate'),
      onSelect: () =>
        duplicate.mutate({
          id: article.id,
          title: t('kb-article-copy-title', '{{title}} (copy)', { title: article.title }),
        }),
    },
    {
      value: 'delete',
      icon: <IconTrash />,
      label: t('delete', 'Delete'),
      onSelect: () => void deleteArticles([article.id]),
    },
  ];
};

/** The title opens the article on its own page, where it is written. */
export const ArticleTitle = ({ article }: { article: ArticleRef }) => (
  <Link
    to={articlePath(article.id)}
    className={buttonVariants({
      variant: 'ghost',
      className: 'h-auto w-full min-w-0 justify-start px-1 text-left whitespace-normal',
    })}
  >
    <span className="line-clamp-2 wrap-anywhere" title={article.title}>
      {article.title}
    </span>
  </Link>
);

/**
 * The status, which article managers change in place. Scheduling needs a time, so it is set in
 * the article's page.
 */
export const StatusPicker = ({ article }: { article: ArticleRef }) => {
  const { t } = useTranslation('frontline');
  const statuses = useStatusNames();
  const can = useKbAccess();
  const update = useMutation(orpc.knowledgebase.articles.update.mutationOptions(useKbChange()));

  if (!can.articles) return <StatusBadge status={article.status} />;

  return (
    <Select
      value={article.status}
      onValueChange={(status) => update.mutate({ id: article.id, status })}
    >
      <Select.Trigger
        variant="flush"
        aria-label={t('kb-status-of', 'Status of {{title}}', { title: article.title })}
      >
        <StatusBadge status={article.status} />
      </Select.Trigger>
      <Select.Content>
        {ARTICLE_STATUSES.map((status) => (
          <Select.Item key={status} value={status} disabled={status === 'scheduled'}>
            {statuses[status]}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
};

/**
 * A list row's status as its icon, which article managers change in place, as a task's on
 * Operation's rows; the row then moves to that status's group. Scheduling needs a time, so it is
 * set in the article's page and offered here only to an article already scheduled.
 */
export const StatusRowPicker = ({ article }: { article: ArticleRef }) => {
  const { t } = useTranslation('frontline');
  const statuses = useStatusNames();
  const can = useKbAccess();
  const update = useMutation(orpc.knowledgebase.articles.update.mutationOptions(useKbChange()));

  return (
    <RowPicker
      label={t('kb-status-of', 'Status of {{title}}', { title: article.title })}
      iconOnly
      disabled={!can.articles}
      value={article.status}
      onChange={(status) => update.mutate({ id: article.id, status })}
      options={ARTICLE_STATUSES.filter(
        (status) => status !== 'scheduled' || article.status === 'scheduled',
      ).map((status) => ({
        value: status,
        label: statuses[status],
        icon: <StatusIcon status={status} />,
      }))}
    />
  );
};

/** The category, which article managers move the article to in place. */
export const CategoryPicker = ({ article, topicId }: { article: ArticleRef; topicId: string }) => {
  const { t } = useTranslation('frontline');
  const can = useKbAccess();
  const rows = useCategories(topicId).data ?? [];
  const update = useMutation(orpc.knowledgebase.articles.update.mutationOptions(useKbChange()));

  if (!can.articles) {
    const row = rows.find((one) => one.id === article.categoryId);

    return (
      row && (
        <span className="block truncate">
          <CategoryLabel row={row} />
        </span>
      )
    );
  }

  return (
    <CategorySelect
      topicId={topicId}
      value={article.categoryId}
      onChange={(categoryId) => update.mutate({ id: article.id, categoryId })}
      label={t('kb-category-of', 'Category of {{title}}', { title: article.title })}
      variant="flush"
    />
  );
};

import { IconComponent, Select, RecordLink } from 'erxes-ui';
import { Link } from 'react-router-dom';
import { NavGroup } from '~/shared/RecordWorkspace.tsx';
import { categoryIcon } from './categoryIcon.ts';
import { useTranslation } from 'react-i18next';
import {
  categoryArticlesPath,
  type CategoryRow,
  subtreeOf,
  useAllTopics,
  useCategories,
} from './useKnowledgeBase.ts';
import { KB_CATEGORY_TYPE, KB_TOPIC_TYPE } from '~/plugin.ts';
import { IconBook } from '@tabler/icons-react';
import { useInForm } from '~/shared/hooks.ts';

/** Space before a category's title, one step per level it sits below the top. */
export const Indent = ({ depth }: { depth: number }) =>
  Array.from({ length: Math.min(depth, 6) }, (_, level) => (
    <span key={level} aria-hidden className="inline-block w-4 shrink-0" />
  ));

export const CategoryLabel = ({ row, depth = 0 }: { row: CategoryRow; depth?: number }) => (
  <span className="flex min-w-0 items-center">
    <Indent depth={depth} />
    <IconComponent name={categoryIcon(row.icon)} className="mr-2 size-4 shrink-0" />
    <span className="min-w-0 wrap-anywhere in-[button]:truncate">{row.title}</span>
  </span>
);

/** A category's icon and title, a link to it; nothing until its topic's categories load. */
export const CategoryLink = ({ topicId, id }: { topicId: string; id: string }) => {
  const row = useCategories(topicId).data?.find((one) => one.id === id);

  if (!row) return null;

  return (
    <RecordLink look="chip" record={{ contentType: KB_CATEGORY_TYPE, contentId: id }}>
      <IconComponent name={categoryIcon(row.icon)} className="size-4 shrink-0" />
      <span className="truncate">{row.title}</span>
    </RecordLink>
  );
};

/** A topic's title, a link to it. */
export const TopicLink = ({ id }: { id: string }) => {
  const topic = useAllTopics().find((one) => one.id === id);

  if (!topic) return null;

  return (
    <RecordLink look="chip" record={{ contentType: KB_TOPIC_TYPE, contentId: id }}>
      <IconBook className="size-4 shrink-0" />
      <span className="truncate">{topic.title}</span>
    </RecordLink>
  );
};

export const CategoryNav = ({ topicId, current }: { topicId: string; current: string }) => {
  const { t } = useTranslation('frontline');
  const rows = useCategories(topicId).data;

  if (!rows?.length) return null;

  return (
    <NavGroup label={t('kb-categories', 'Categories')}>
      {rows.map((row) => (
        <li key={row.id}>
          <Link
            to={categoryArticlesPath(topicId, row.id)}
            aria-current={row.id === current ? 'page' : undefined}
            className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent aria-[current=page]:bg-primary/10 aria-[current=page]:text-primary-text"
          >
            <CategoryLabel row={row} depth={row.depth} />
            <span className="text-xs text-muted-foreground tabular-nums">{row.articleCount}</span>
          </Link>
        </li>
      ))}
    </NavGroup>
  );
};

/** A select's options for the categories, in tree order and indented; `depth` adds to each. */
const CategoryOptions = ({ rows, depth = 0 }: { rows: CategoryRow[]; depth?: number }) =>
  rows.map((row) => (
    <Select.Item key={row.id} value={row.id}>
      <CategoryLabel row={row} depth={row.depth + depth} />
    </Select.Item>
  ));

/** One of the topic's categories, in tree order; `variant` for a table cell or a panel row. */
export const CategorySelect = ({
  topicId,
  value,
  onChange,
  label,
  variant,
}: {
  topicId: string;
  value: string;
  onChange: (id: string) => void;
  label: string;
  variant?: 'flush' | 'field';
}) => {
  const rows = useCategories(topicId).data ?? [];
  const selected = rows.find((row) => row.id === value);

  return (
    <Select value={value} onValueChange={onChange}>
      <Select.Trigger aria-label={label} variant={variant} className="min-w-0">
        <Select.Value className="mr-1 min-w-0 flex-1 text-left" title={selected?.title}>
          {selected && <CategoryLabel row={selected} />}
        </Select.Value>
      </Select.Trigger>
      <Select.Content className="max-w-sm">
        <CategoryOptions rows={rows} />
      </Select.Content>
    </Select>
  );
};

const NO_PARENT = 'none';

/**
 * The category a category sits under in `topicId`, or none for the top level. `categoryId`'s own
 * subtree is left out, since a category can't go under itself.
 */
export const ParentSelect = ({
  topicId,
  categoryId,
  value,
  onChange,
}: {
  topicId: string;
  categoryId?: string;
  value: string | null;
  onChange: (parentId: string | null) => void;
}) => {
  const { t } = useTranslation('frontline');
  const variant = useInForm() ? 'default' : 'field';
  const rows = useCategories(topicId).data ?? [];
  const below = categoryId ? subtreeOf(rows, categoryId) : [];

  return (
    <Select
      value={value ?? NO_PARENT}
      onValueChange={(parentId) => onChange(parentId === NO_PARENT ? null : parentId)}
    >
      <Select.Trigger variant={variant} aria-label={t('kb-parent-category', 'Parent category')}>
        <Select.Value />
      </Select.Trigger>
      <Select.Content>
        <Select.Item value={NO_PARENT}>
          {t('kb-no-parent-category', 'No parent category')}
        </Select.Item>
        <CategoryOptions rows={rows.filter((row) => !below.includes(row.id))} depth={1} />
      </Select.Content>
    </Select>
  );
};

/** The topic a category is in. */
export const TopicSelect = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (topicId: string) => void;
}) => {
  const { t } = useTranslation('frontline');
  const variant = useInForm() ? 'default' : 'field';
  const topics = useAllTopics();

  return (
    <Select value={value} onValueChange={onChange}>
      <Select.Trigger variant={variant} aria-label={t('kb-topic', 'Topic')}>
        <Select.Value />
      </Select.Trigger>
      <Select.Content>
        {topics.map((topic) => (
          <Select.Item key={topic.id} value={topic.id}>
            {topic.title}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
};

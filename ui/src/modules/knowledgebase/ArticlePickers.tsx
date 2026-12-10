import { IconFolder, IconLock, IconPlus, IconWorld } from '@tabler/icons-react';
import { Button, IconTip, Select, Skeleton, useOpenRecord } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KB_CATEGORY_TYPE } from '~/plugin.ts';
import { CategorySelect } from './CategoryTree.tsx';
import { useCategories, useKbAccess } from './useKnowledgeBase.ts';

/**
 * The new article's category: one just made, else the one picked, else the one the member came
 * from, else the topic's first. `makeNew` drafts one in core's side panel, beside the page.
 */
export const useCategoryPick = (topicId: string, picked: string | null, opened: string | null) => {
  const { data: rows, error } = useCategories(topicId);
  const { openNew } = useOpenRecord();
  const [before, setBefore] = useState<string[] | null>(null);
  const made = before && rows?.find((row) => !before.includes(row.id))?.id;
  const wanted = [made, picked, opened].find((id) => rows?.some((row) => row.id === id));

  return {
    rows,
    error,
    categoryId: wanted ?? rows?.[0]?.id ?? '',
    forgetMade: () => setBefore(null),
    makeNew: () => {
      setBefore(rows?.map((row) => row.id) ?? []);
      openNew(KB_CATEGORY_TYPE, { topicId });
    },
  };
};

type CategoryPick = ReturnType<typeof useCategoryPick>;

export const CategoryPicker = ({
  topicId,
  pick,
  missing,
  onChange,
}: {
  topicId: string;
  pick: CategoryPick;
  missing: boolean;
  onChange: (categoryId: string) => void;
}) => {
  const { t } = useTranslation('frontline');
  const can = useKbAccess();
  const newCategory = t('kb-new-category', 'New category');

  if (pick.error)
    return (
      <p role="alert" className="text-xs text-destructive-text">
        {pick.error.message}
      </p>
    );

  if (!pick.rows) return <Skeleton className="h-7 w-32" />;

  if (pick.rows.length === 0)
    return (
      <>
        {can.categories && (
          <Button type="button" variant="dashed" onClick={pick.makeNew}>
            <IconPlus />
            {newCategory}
          </Button>
        )}
        {(missing || !can.categories) && (
          <span role="alert" className="text-xs text-destructive-text">
            {t('kb-category-first', 'Add a category to this topic before its first article.')}
          </span>
        )}
      </>
    );

  return (
    <div className="flex min-w-0 items-center gap-1">
      <div className="max-w-64 min-w-0">
        <CategorySelect
          topicId={topicId}
          value={pick.categoryId}
          onChange={onChange}
          label={t('kb-category', 'Category')}
          icon={<IconFolder />}
        />
      </div>
      {can.categories && (
        <IconTip label={newCategory}>
          <Button
            type="button"
            variant="ghost"
            tone="muted"
            size="icon"
            aria-label={newCategory}
            onClick={pick.makeNew}
          >
            <IconPlus />
          </Button>
        </IconTip>
      )}
    </div>
  );
};

export const AudiencePicker = ({
  isPrivate,
  onChange,
}: {
  isPrivate: boolean;
  onChange: (isPrivate: boolean) => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <div>
      <Select
        value={isPrivate ? 'team' : 'everyone'}
        onValueChange={(next) => onChange(next === 'team')}
      >
        <Select.Trigger aria-label={t('kb-audience', 'Who can read it')}>
          {isPrivate ? <IconLock /> : <IconWorld />}
          <Select.Value />
        </Select.Trigger>
        <Select.Content>
          <Select.Item value="everyone">{t('kb-everyone', 'Everyone')}</Select.Item>
          <Select.Item value="team">{t('kb-team-only', 'Team only')}</Select.Item>
        </Select.Content>
      </Select>
    </div>
  );
};

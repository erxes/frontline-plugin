import {
  IconAlignLeft,
  IconArticle,
  IconBook,
  IconCode,
  IconDots,
  IconFolderUp,
  IconIcons,
  IconTrash,
} from '@tabler/icons-react';
import type { InferClientInputs } from '@orpc/client';
import { useMutation } from '@tanstack/react-query';
import type { Client } from '@frontline/api';
import { categoryIcon } from './categoryIcon.ts';
import {
  Button,
  IconPicker,
  PanelField,
  PanelSection,
  Skeleton,
  TextField,
  type TRecordSlotProps,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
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
import { ParentSelect, TopicSelect, TopicLink, CategoryLink } from './CategoryTree.tsx';
import { useDeleteCategories } from './useKbDeletes.ts';
import {
  type Category,
  categoryArticlesPath,
  useCategory,
  useKbAccess,
  useKbChange,
} from './useKnowledgeBase.ts';

const useEditCategory = (id: string) => {
  const update = useMutation(orpc.knowledgebase.categories.update.mutationOptions(useKbChange()));

  return (fields: Omit<InferClientInputs<Client>['knowledgebase']['categories']['update'], 'id'>) =>
    update.mutate({ id, ...fields });
};

/** The category's title, renamed in place by category managers. */
export const CategoryTitle = ({ contentId }: TRecordSlotProps) => {
  const category = useCategory(contentId);
  const can = useKbAccess();
  const edit = useEditCategory(contentId);

  if (category.isPending) return <Skeleton className="h-5 w-40" />;

  if (category.isError) return category.error.message;

  return (
    <TitleField
      scope={`frontline-kb-category.${contentId}.title`}
      value={category.data.title}
      canEdit={can.categories}
      onSave={(title) => edit({ title })}
    />
  );
};

/** Under the title: the topic it is in, and the category above it. */
export const CategorySubtitle = ({ contentId }: TRecordSlotProps) => {
  const { data: category } = useCategory(contentId);

  if (!category) return null;

  return (
    <>
      <TopicLink id={category.topicId} />
      {category.parentId && <CategoryLink topicId={category.topicId} id={category.parentId} />}
    </>
  );
};

/** The header's menu: the category's articles, and deleting it for category managers. */
export const CategoryActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const can = useKbAccess();
  const navigate = useNavigate();
  const category = useCategory(contentId).data;
  const { deleteCategories } = useDeleteCategories();

  if (!category) return null;

  return (
    <ActionsMenu
      trigger={
        <Button variant="ghost" size="icon" aria-label={t('kb-category-menu', 'Category actions')}>
          <IconDots />
        </Button>
      }
      actions={[
        {
          value: 'articles',
          icon: <IconArticle />,
          label: t('kb-view-articles', 'View articles'),
          onSelect: () => void navigate(categoryArticlesPath(category.topicId, category.id)),
        },
        ...(can.categories
          ? [
              {
                value: 'delete',
                icon: <IconTrash />,
                label: t('delete', 'Delete'),
                onSelect: () => void deleteCategories([contentId]),
              },
            ]
          : []),
      ]}
    />
  );
};

/** The category's fields, edited in place by category managers. */
const CategoryFields = ({ category }: { category: Category }) => {
  const { t } = useTranslation('frontline');
  const can = useKbAccess();
  const edit = useEditCategory(category.id);
  const scope = `frontline-kb-category.${category.id}`;

  return (
    <ReadOnly when={!can.categories}>
      <PanelField
        icon={IconAlignLeft}
        label={t('description', 'Description')}
        empty={!category.description}
      >
        <TextField
          scope={`${scope}.description`}
          value={category.description ?? ''}
          placeholder={t('add-description', 'Add a description')}
          onSave={(description) => edit({ description })}
        />
      </PanelField>
      <PanelField icon={IconCode} label={t('kb-code', 'Code')} empty={!category.code}>
        <TextField
          scope={`${scope}.code`}
          value={category.code ?? ''}
          placeholder={t('kb-code', 'Code')}
          onSave={(code) => edit({ code })}
        />
      </PanelField>
      <PanelField icon={IconIcons} label={t('icon', 'Icon')} cell={false}>
        <IconPicker
          aria-label={t('icon', 'Icon')}
          value={categoryIcon(category.icon)}
          onValueChange={(icon) => edit({ icon })}
          className="w-min"
        />
      </PanelField>
      <PanelField
        icon={IconFolderUp}
        label={t('kb-parent-category', 'Parent category')}
        cell={false}
        empty={!category.parentId}
      >
        <ParentSelect
          topicId={category.topicId}
          categoryId={category.id}
          value={category.parentId}
          onChange={(parentId) => edit({ parentId })}
        />
      </PanelField>
      {/* Moving to another topic takes its subcategories and articles along, to the top level. */}
      <PanelField icon={IconBook} label={t('kb-topic', 'Topic')} cell={false}>
        <TopicSelect value={category.topicId} onChange={(topicId) => edit({ topicId })} />
      </PanelField>
    </ReadOnly>
  );
};

/** The Detail tab: the category's articles, its fields and who made it. */
export const CategoryDetail = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const category = useCategory(contentId);

  if (category.isPending) return <PanelSkeleton />;

  if (category.isError) return <PanelError>{category.error.message}</PanelError>;

  const { data } = category;

  return (
    <>
      <PanelSection title={t('general', 'General')}>
        <PanelField icon={IconArticle} label={t('articles', 'Articles')} cell={false}>
          <PageLink
            to={categoryArticlesPath(data.topicId, data.id)}
            label={t('kb-view-articles', 'View articles')}
            count={data.articleCount}
          />
        </PanelField>
        <CategoryFields category={data} />
      </PanelSection>
      <RecordMeta createdBy={data.createdBy} createdAt={data.createdAt} />
    </>
  );
};

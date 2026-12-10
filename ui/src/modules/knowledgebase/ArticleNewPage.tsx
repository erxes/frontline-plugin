import { useMutation } from '@tanstack/react-query';
import { Button, Editor, Input, PageContainer, ScrollArea, Skeleton, toast } from 'erxes-ui';
import { type KeyboardEvent, type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { useDiscard } from '~/shared/drafts.ts';
import { FileList } from '~/shared/Files.tsx';
import { ListError } from '~/shared/List.tsx';
import { useNewArticle } from './articleDraft.ts';
import { AudiencePicker, CategoryPicker, useCategoryPick } from './ArticlePickers.tsx';
import { FileDropZone, useFileDrop } from './ArticleFiles.tsx';
import { KbHeader } from './KbHeader.tsx';
import {
  articlePath,
  categoryArticlesPath,
  topicPath,
  useKbAccessQuery,
  useKbChange,
  useTopic,
} from './useKnowledgeBase.ts';

/** Enter in the title goes on to the body, rather than saving an article just named. */
const toBody = (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;

  event.preventDefault();
  event.currentTarget.form?.querySelector<HTMLElement>('[contenteditable="true"]')?.focus();
};

/** The new article's fields and files, and what saves it or throws it away. */
const useArticleForm = (topicId: string) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const opened = useSearchParams()[0].get('category');
  const article = useNewArticle(topicId);
  const pick = useCategoryPick(topicId, article.draft.categoryId, opened);
  const { categoryId } = pick;
  const [missing, setMissing] = useState(false);
  const { onSuccess } = useKbChange();

  const create = useMutation(
    orpc.knowledgebase.articles.create.mutationOptions({
      onSuccess: ({ id, status }) => {
        article.clear();
        onSuccess();
        toast({
          variant: 'success',
          title:
            status === 'publish'
              ? t('kb-article-published', 'Article published')
              : t('kb-draft-saved', 'Draft saved'),
        });
        void navigate(articlePath(id), { replace: true });
      },
    }),
  );

  const discard = useDiscard(article.written, article.clear, () => {
    void navigate(opened ? categoryArticlesPath(topicId, opened) : topicPath(topicId));
  });

  const busy = create.isPending || article.files.some((file) => !file.error);

  // onSubmit rather than a form action, which would clear the fields when the API refuses them.
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMissing(!categoryId);

    const pressed = new FormData(event.currentTarget, event.nativeEvent.submitter).get('status');

    if (categoryId && !busy)
      create.mutate({
        ...article.draft,
        categoryId,
        status: pressed === 'publish' ? 'publish' : 'draft',
      });
  };

  return {
    ...article,
    pick,
    missing,
    pickCategory: (next: string) => {
      pick.forgetMade();
      article.edit({ categoryId: next });
    },
    busy,
    error: create.error,
    submit,
    discard,
  };
};

type ArticleFormState = ReturnType<typeof useArticleForm>;

/** Cancel, Save draft and Publish, at the page's foot however long the article is. */
const FormFoot = ({ form }: { form: ArticleFormState }) => {
  const { t } = useTranslation('frontline');

  return (
    <div className="flex shrink-0 items-center justify-end gap-2 border-t bg-background px-6 py-3">
      {form.error && (
        <p role="alert" className="mr-auto text-xs text-destructive-text">
          {form.error.message}
        </p>
      )}
      <Button type="button" variant="ghost" onClick={() => void form.discard()}>
        {t('cancel', 'Cancel')}
      </Button>
      <Button type="submit" variant="outline" name="status" value="draft" disabled={form.busy}>
        {t('kb-save-draft', 'Save draft')}
      </Button>
      <Button type="submit" name="status" value="publish" disabled={form.busy}>
        {t('kb-publish', 'Publish')}
      </Button>
    </div>
  );
};

const ArticleForm = ({ topicId }: { topicId: string }) => {
  const { t } = useTranslation('frontline');
  const form = useArticleForm(topicId);
  const { draft, edit } = form;
  const drop = useFileDrop(form.addFiles);

  return (
    <form onSubmit={form.submit} {...drop.handlers} className="flex min-h-0 flex-1 flex-col">
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-6 py-8">
          <Input
            variant="flush"
            text="title"
            required
            pattern=".*\S.*"
            maxLength={200}
            aria-label={t('title', 'Title')}
            title={t('kb-enter-article-title', 'Enter article title')}
            placeholder={t('title', 'Title')}
            value={draft.title}
            onChange={(event) => edit({ title: event.target.value })}
            onKeyDown={toBody}
          />
          <div className="flex flex-wrap items-center gap-2">
            <CategoryPicker
              topicId={topicId}
              pick={form.pick}
              missing={form.missing}
              onChange={form.pickCategory}
            />
            <AudiencePicker
              isPrivate={draft.isPrivate}
              onChange={(isPrivate) => edit({ isPrivate })}
            />
          </div>
          <Editor
            isHTML
            initialContent={draft.content}
            onChange={(content) => edit({ content })}
            label={t('kb-article', 'Article')}
            placeholder={t('kb-write-article', 'Write the article…')}
            className="h-auto min-h-80 [&_.bn-editor]:min-h-80"
          />
          <FileDropZone
            label={t('kb-drop-file', 'Drop a PDF, Word or Excel file to fill it in')}
            files={form.files}
            dragging={drop.dragging}
            onFiles={form.addFiles}
            onStored={form.fileStored}
            onRemove={form.removeFile}
          />
          <FileList
            files={draft.attachments}
            onRemove={(file) =>
              edit({ attachments: draft.attachments.filter((kept) => kept !== file) })
            }
          />
        </div>
      </ScrollArea>
      <FormFoot form={form} />
    </form>
  );
};

/**
 * A new article of the topic, written whole on one page: its title, category, audience and body,
 * or a file that fills it in. Nothing saves until Save draft or Publish; then it opens on its own
 * page, where the rest of it is set.
 */
export const ArticleNewPage = () => {
  const { t } = useTranslation('frontline');
  const { topicId = '' } = useParams();
  const topic = useTopic(topicId);
  const access = useKbAccessQuery();
  const error = topic.error ?? access.error;

  return (
    <PageContainer>
      <KbHeader topicId={topicId} label={t('kb-new-article', 'New article')} />
      {error ? (
        <ListError error={error} />
      ) : !topic.data || !access.data ? (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-8" aria-busy>
          <Skeleton className="h-9 w-2/3" />
          <Skeleton className="h-7 w-1/3" />
          <Skeleton className="h-80 w-full" />
        </div>
      ) : access.data.articles ? (
        <ArticleForm key={topicId} topicId={topicId} />
      ) : (
        <ListError error={new Error(t('kb-cannot-write', "You can't write articles here"))} />
      )}
    </PageContainer>
  );
};

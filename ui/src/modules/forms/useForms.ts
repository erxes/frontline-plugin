import type { InferClientInputs, InferClientOutputs } from '@orpc/client';
import { type InfiniteData, useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import type { Client } from '@frontline/api';
import { useListFilterParams } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { type PageParam, pageOptions, usePaged } from '~/shared/paging.ts';
import { PLUGIN } from '~/plugin.ts';
import { useChange, useOptimistic } from '~/shared/hooks.ts';
import { tagsOf } from '~/shared/reference.ts';
import { useListParams } from '~/shared/listPath.ts';
import { useConfirmDelete } from '~/shared/Records.tsx';

/** The organisation's form tags, for the list's tag cell and filter. */
export const formTags = tagsOf('form');

type Outputs = InferClientOutputs<Client>['forms'];

type Inputs = InferClientInputs<Client>['forms'];

export type Form = Outputs['get'];

export type FormStatus = Form['status'];

export type LoadType = Form['loadType'];

export type FormField = Outputs['fields']['list'][number];

export type Submission = Outputs['submissions']['get'];

/** Where the forms live, as the old plugin had them. */
export const FORMS_PATH = `/${PLUGIN}/forms`;

/** A form page's sections, one address each; its fields are the page's own. */
export const FORM_SECTIONS = ['builder', 'settings', 'install', 'submissions', 'activity'] as const;

export type FormSection = (typeof FORM_SECTIONS)[number];

/** A form's own page, open at `section`. */
export const formPath = (id: string, section: FormSection = 'builder') =>
  `${FORMS_PATH}/${encodeURIComponent(id)}${section === 'builder' ? '' : `/${section}`}`;

/** The statuses in the order the list groups them. */
export const FORM_STATUSES = ['active', 'archived'] as const satisfies readonly FormStatus[];

export const LOAD_TYPES = [
  'embedded',
  'popup',
  'shoutbox',
  'dropdown',
  'slideInLeft',
  'slideInRight',
] as const satisfies readonly LoadType[];

/** A status as members read it. */
export const useStatusNames = (): Record<FormStatus, string> => {
  const { t } = useTranslation('frontline');

  return { active: t('active', 'Active'), archived: t('archived', 'Archived') };
};

/** How an embed opens, as members read it. */
export const useLoadTypeNames = (): Record<LoadType, string> => {
  const { t } = useTranslation('frontline');

  return {
    embedded: t('form-embedded', 'Embedded'),
    popup: t('form-popup', 'Popup'),
    shoutbox: t('form-shoutbox', 'Shoutbox'),
    dropdown: t('form-dropdown', 'Dropdown'),
    slideInLeft: t('form-slide-in-left', 'Slide in from the left'),
    slideInRight: t('form-slide-in-right', 'Slide in from the right'),
  };
};

/** The forms of the member's channels, or of the one the page is inside, newest first, a page at a time, narrowed by the filter bar. */
export const useForms = () => {
  const filter = useListParams();

  return usePaged(
    useInfiniteQuery(
      orpc.forms.list.infiniteOptions({
        input: ({ cursor }: PageParam) => ({ ...filter, cursor }),
        ...pageOptions,
      }),
    ),
    (page) => page.forms,
  );
};

export const useForm = (id: string) =>
  useQuery(orpc.forms.get.queryOptions({ input: { id }, enabled: Boolean(id) }));

/** The form's fields, step by step, in order. */
export const useFormFields = (formId: string) =>
  useQuery(orpc.forms.fields.list.queryOptions({ input: { formId }, enabled: Boolean(formId) }));

/**
 * Puts a step's fields in a new order at once, those dragged in from another step included, then
 * saves it in one call; a refusal shows and the saved order comes back. A form's saves run one at
 * a time in drop order, so a quick move back reaches the server last.
 */
export const useArrangeFields = (formId: string) => {
  const queryKey = orpc.forms.fields.list.queryKey({ input: { formId } });

  const arrange = useMutation(
    orpc.forms.fields.arrange.mutationOptions({
      scope: { id: `frontline-arrange-${formId}` },
      ...useOptimistic(
        [queryKey, orpc.forms.key()],
        (queryClient, { pageNumber, ids }: Inputs['fields']['arrange']) =>
          queryClient.setQueryData(queryKey, (fields) =>
            fields
              ?.map((field) =>
                ids.includes(field.id)
                  ? { ...field, pageNumber, order: ids.indexOf(field.id) }
                  : field,
              )
              .toSorted((a, b) => a.pageNumber - b.pageNumber || a.order - b.order),
          ),
      ),
    }),
  );

  return (pageNumber: number, ids: string[]) => arrange.mutate({ formId, pageNumber, ids });
};

/** The form's submissions, newest first, a page at a time, narrowed by the filter bar. */
export const useSubmissions = (formId: string) => {
  const filter = useListFilterParams();

  return usePaged(
    useInfiniteQuery(
      orpc.forms.submissions.list.infiniteOptions({
        input: ({ cursor }: PageParam) => ({ formId, ...filter, cursor }),
        ...pageOptions,
      }),
    ),
    (page) => page.submissions,
  );
};

/** Refetches every form query after a change, and shows a refusal. */
export const useFormChange = () => useChange(orpc.forms.key());

/**
 * Saves one change to a form at a time, in the order they were made. The lists and the form show
 * it at once, so a second tag picked before the first saves keeps both; a refusal puts them back.
 */
export const useEditForm = (id: string) => {
  const update = useMutation(
    orpc.forms.update.mutationOptions({
      scope: { id: `frontline-form-${id}` },
      ...useOptimistic(
        [orpc.forms.key()],
        (queryClient, { id: _id, ...fields }: Inputs['update']) => {
          const apply = <Row extends { id: string }>(form: Row): Row =>
            form.id === id ? { ...form, ...fields } : form;

          queryClient.setQueriesData<InfiniteData<Outputs['list']>>(
            { queryKey: orpc.forms.list.key({ type: 'infinite' }) },
            (data) =>
              data && {
                ...data,
                pages: data.pages.map((page) => ({ ...page, forms: page.forms.map(apply) })),
              },
          );
          queryClient.setQueryData(
            orpc.forms.get.queryKey({ input: { id } }),
            (form) => form && apply(form),
          );
        },
      ),
    }),
  );

  return (fields: Omit<Parameters<typeof update.mutate>[0], 'id'>) =>
    update.mutate({ id, ...fields });
};

/** Asks for "delete" to be typed, then deletes the forms with their fields and submissions. */
export const useDeleteForms = () => {
  const { t } = useTranslation('frontline');
  const confirm = useConfirmDelete();
  const remove = useMutation(orpc.forms.remove.mutationOptions(useFormChange()));

  const deleteForms = async (ids: string[], done?: () => void) => {
    await confirm(
      t('delete-forms-confirm', {
        defaultValue_one: 'Delete this form and its submissions?',
        defaultValue_other: 'Delete {{count}} forms and their submissions?',
        count: ids.length,
      }),
    );
    remove.mutate({ ids }, { onSuccess: done });
  };

  return { deleteForms, isPending: remove.isPending };
};

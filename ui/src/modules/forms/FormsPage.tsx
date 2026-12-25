import { PageCustomers } from '~/shared/Person.tsx';
import { usePageCustomers } from '~/shared/customers.ts';
import { memberQueries } from '@erxes/core-contract/client';
import {
  IconAddressBook,
  IconCalendarPlus,
  IconCalendarUp,
  IconEye,
  IconForms,
  IconLetterCase,
  IconLayoutBottombar,
  IconProgressCheck,
  IconTag,
} from '@tabler/icons-react';
import {
  Button,
  DisplayMenu,
  ListFilter,
  PageContainer,
  RecordList,
  type TListFilterField,
  useListDisplay,
  useOpenRecord,
  ViewBar,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { FORM_TYPE } from '~/plugin.ts';
import { useManagedChannels } from '~/shared/ChannelSelect.tsx';
import { ArchiveButtons } from '~/shared/ArchiveButtons.tsx';
import { AppHeader } from '~/shared/Header.tsx';
import { CreateButton, ListEmpty, ListError, PagedList } from '~/shared/List.tsx';
import { useListParams } from '~/shared/listPath.ts';
import { DeleteButton, ListSelectionBar, SelectionBar } from '~/shared/Records.tsx';
import { useSetFormStatus } from './FormCells.tsx';
import { FormList, FormsTable } from './FormRows.tsx';
import {
  FORM_STATUSES,
  formTags,
  LOAD_TYPES,
  useDeleteForms,
  useForms,
  useLoadTypeNames,
  useStatusNames,
} from './useForms.ts';
import { useChannelField } from '~/shared/channelField.ts';

const LIST = 'frontline-forms';

/** Grouped by status first; the table shows every column. */
const DISPLAYS = ['list', 'table'] as const;

/** Archives, reactivates or deletes the selected forms, each in one request. */
const BulkActions = ({ selected, clear }: { selected: string[]; clear: () => void }) => {
  const setStatus = useSetFormStatus();
  const { deleteForms, isPending } = useDeleteForms();

  return (
    <>
      <ArchiveButtons
        disabled={setStatus.isPending}
        set={(status) => setStatus.mutate({ ids: selected, status }, { onSuccess: clear })}
      />
      <DeleteButton disabled={isPending} onClick={() => void deleteForms(selected, clear)} />
    </>
  );
};

const bulk = (selected: string[], clear: () => void) => (
  <BulkActions selected={selected} clear={clear} />
);

/** What the forms list's filter bar offers; the API applies it (`forms.ts`). */
const useFields = (): TListFilterField[] => {
  const { t } = useTranslation('frontline');
  const statuses = useStatusNames();
  const loadTypes = useLoadTypeNames();
  const channelField = useChannelField();

  return [
    { path: 'subject.name', label: t('name', 'Name'), type: 'text', icon: IconLetterCase },
    {
      path: 'subject.title',
      label: t('form-title', 'Form title'),
      type: 'text',
      icon: IconLetterCase,
    },
    {
      path: 'subject.status',
      label: t('status', 'Status'),
      type: 'select',
      icon: IconProgressCheck,
      options: FORM_STATUSES.map((status) => ({ value: status, label: statuses[status] })),
    },
    ...channelField,
    {
      path: 'subject.loadType',
      label: t('form-load-type', 'Shows as'),
      type: 'select',
      icon: IconLayoutBottombar,
      options: LOAD_TYPES.map((type) => ({ value: type, label: loadTypes[type] })),
    },
    { path: 'subject.tagIds', label: t('tags', 'Tags'), type: 'tags', icon: IconTag },
    { path: 'subject.viewCount', label: t('form-views', 'Views'), type: 'number', icon: IconEye },
    {
      path: 'subject.contactsGathered',
      label: t('form-contacts', 'Contacts'),
      type: 'number',
      icon: IconAddressBook,
    },
    { path: 'subject.createdBy', label: t('created-by', 'Created by'), type: 'member' },
    {
      path: 'subject.createdAt',
      label: t('created-at', 'Created at'),
      type: 'date',
      icon: IconCalendarPlus,
    },
    {
      path: 'subject.updatedAt',
      label: t('updated-at', 'Updated at'),
      type: 'date',
      icon: IconCalendarUp,
    },
  ];
};

/**
 * The forms of the member's channels, under core's list bar, grouped by status or as a table (the
 * Display menu), newest first and a page at a time. A form opens in core's side panel, and Create
 * form drafts one there.
 */
export const FormsPage = () => {
  const list = useForms();

  const customers = usePageCustomers(
    list.data?.pages.map((page) => page.forms.map((form) => form.lastSubmittedBy)),
  );

  return (
    <PageCustomers value={customers}>
      <Forms list={list} />
    </PageCustomers>
  );
};

const Forms = ({ list }: { list: ReturnType<typeof useForms> }) => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const [display] = useListDisplay(LIST, DISPLAYS);
  const canCreate = useManagedChannels().length > 0;

  const filter = JSON.stringify(useListParams());
  const { rows: forms, totalCount, isPending, error } = list;

  const manage = forms.some((form) => form.canManage);
  // The panel asks which channel the form joins.
  const create = () => openNew(FORM_TYPE, {});

  return (
    <PageContainer>
      <AppHeader icon={IconForms} app={{ label: t('forms', 'Forms') }}>
        <CreateButton
          allowed={canCreate}
          label={t('create-form', 'Create form')}
          onClick={create}
        />
      </AppHeader>
      <ViewBar allLabel={t('all-forms', 'All forms')}>
        <ListFilter
          id={LIST}
          fields={useFields()}
          members={memberQueries}
          tags={formTags}
          totalCount={totalCount}
        >
          <DisplayMenu list={LIST} displays={DISPLAYS} />
        </ListFilter>
      </ViewBar>
      {error ? (
        <ListError error={error} />
      ) : !isPending && forms.length === 0 ? (
        <ListEmpty
          icon={<IconForms />}
          title={t('no-forms-yet', 'No forms yet')}
          description={t(
            'no-forms-description',
            'Build a form to gather leads and feedback on your site.',
          )}
          action={canCreate && <Button onClick={create}>{t('create-form', 'Create form')}</Button>}
        />
      ) : display === 'table' ? (
        <FormsTable key={filter} forms={forms} manage={manage} paging={list}>
          {manage && <SelectionBar>{bulk}</SelectionBar>}
        </FormsTable>
      ) : (
        <RecordList.Provider key={filter} listId={LIST}>
          <PagedList paging={list}>
            {isPending ? <RecordList.Skeleton /> : <FormList forms={forms} />}
          </PagedList>
          {manage && (
            <ListSelectionBar shown={forms.map((form) => form.id)}>{bulk}</ListSelectionBar>
          )}
        </RecordList.Provider>
      )}
    </PageContainer>
  );
};

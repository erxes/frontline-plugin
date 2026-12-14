import { memberQueries } from '@erxes/core-contract/client';
import {
  IconBook,
  IconBrush,
  IconCalendarPlus,
  IconCalendarUp,
  IconForms,
  IconHelpCircle,
  IconLanguage,
  IconMessage,
  IconExternalLink,
  IconLetterCase,
  IconTrash,
  IconUser,
  IconWorldWww,
} from '@tabler/icons-react';
import {
  Badge,
  Button,
  buttonVariants,
  ListFilter,
  PageContainer,
  RecordTable,
  type RecordTableColumnDef,
  RecordTableInlineCell,
  type TListFilterField,
  useOpenRecord,
  ViewBar,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { HELP_CENTER_TYPE } from '~/plugin.ts';
import { AppHeader } from '~/shared/Header.tsx';
import { CreateButton, ListEmpty, ListError } from '~/shared/List.tsx';
import { MemberLine } from '~/shared/Person.tsx';
import { PickerField } from '~/shared/Pickers.tsx';
import { DeleteButton, type RowAction, RowActions, SelectionBar } from '~/shared/Records.tsx';
import { column as columnOf, DateCell, PagedRows } from '~/shared/Table.tsx';
import {
  type HelpCenter,
  helpCenterPath,
  useCanManageHelpCenters,
  useDeleteHelpCenters,
  useEditHelpCenter,
  useHelpCenters,
  useMessengerOptions,
  useSiteLanguage,
  useTopicOptions,
} from './queries.ts';

const LIST = 'frontline-help-centers';

const column = columnOf<HelpCenter>;

/** The title opens the help center's own page. */
const TitleCell = ({ center }: { center: HelpCenter }) => (
  <RecordTableInlineCell>
    <Link
      to={helpCenterPath(center.id)}
      className={buttonVariants({ variant: 'ghost', className: 'w-full justify-start' })}
    >
      <span className="truncate">{center.title}</span>
    </Link>
  </RecordTableInlineCell>
);

/** The topic the help center shows, picked in place by a manager. */
const TopicCell = ({ center, manage }: { center: HelpCenter; manage: boolean }) => {
  const { t } = useTranslation('frontline');
  const topics = useTopicOptions();
  const edit = useEditHelpCenter(center.id);
  const name = topics.find((topic) => topic.value === center.kbTopicId)?.label ?? t('none', 'None');

  if (!manage)
    return (
      <RecordTableInlineCell>
        <span className="truncate">{name}</span>
      </RecordTableInlineCell>
    );

  return (
    <PickerField
      label={t('kb-topic', 'Knowledge base topic')}
      placeholder={t('none', 'None')}
      display={<span className="truncate">{name}</span>}
      options={topics}
      value={center.kbTopicId ? [center.kbTopicId] : []}
      onValueChange={([kbTopicId]) => edit({ kbTopicId: kbTopicId ?? null })}
      noneLabel={t('none', 'None')}
    />
  );
};

const DomainCell = ({ center }: { center: HelpCenter }) => {
  const { t } = useTranslation('frontline');

  if (!center.hostname) return <RecordTableInlineCell>{t('none', 'None')}</RecordTableInlineCell>;

  const active = center.domainStatus === 'active' && center.sslStatus === 'active';

  return (
    <RecordTableInlineCell>
      <span className="truncate">{center.hostname}</span>
      <Badge variant={active ? 'success' : 'secondary'}>
        {active ? t('active', 'Active') : t('pending', 'Pending')}
      </Badge>
    </RecordTableInlineCell>
  );
};

/** The row's menu: its appearance page, and for managers, delete. */
const MoreCell = ({ center, manage }: { center: HelpCenter; manage: boolean }) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const { deleteCenters } = useDeleteHelpCenters();

  const actions: RowAction[] = [
    {
      value: 'appearance',
      icon: <IconBrush />,
      label: t('appearance', 'Appearance'),
      onSelect: () => void navigate(helpCenterPath(center.id, 'appearance')),
    },
    ...(manage
      ? [
          {
            value: 'delete',
            icon: <IconTrash />,
            label: t('delete', 'Delete'),
            onSelect: () => void deleteCenters([center.id]),
          },
        ]
      : []),
  ];

  return (
    <RowActions
      label={t('help-center-actions', 'Actions for {{title}}', { title: center.title })}
      actions={actions}
    />
  );
};

const useColumns = (manage: boolean, domains: boolean): RecordTableColumnDef<HelpCenter>[] => {
  const { t } = useTranslation('frontline');
  const language = useSiteLanguage();
  const messengers = useMessengerOptions();

  return [
    {
      id: 'more',
      header: () => <RecordTable.ColumnSelector />,
      cell: ({ row }) => <MoreCell center={row.original} manage={manage} />,
      size: 33,
    },
    ...(manage ? [RecordTable.checkboxColumnOf<HelpCenter>()] : []),
    column('title', t('title', 'Title'), IconLetterCase, 240, (center) => (
      <TitleCell center={center} />
    )),
    column('site', t('hc-site', 'Site'), IconExternalLink, 132, (center) => (
      <RecordTableInlineCell>
        <a
          href={center.siteUrl}
          title={center.siteUrl}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1 hover:underline"
        >
          {t('hc-open-site', 'Open the site')} <IconExternalLink className="size-3.5" />
        </a>
      </RecordTableInlineCell>
    )),
    column('language', t('hc-site-language', 'Site language'), IconLanguage, 160, (center) => (
      <RecordTableInlineCell>{language(center.languageCode)}</RecordTableInlineCell>
    )),
    column('topic', t('kb-topic', 'Knowledge base topic'), IconBook, 200, (center) => (
      <TopicCell center={center} manage={manage} />
    )),
    column(
      'channel',
      t('hc-messenger-channel', 'Messenger channel'),
      IconMessage,
      184,
      (center) => {
        const messenger = messengers.data?.find((one) => one.value === center.messengerId);

        return (
          <RecordTableInlineCell>
            <span className="truncate" title={messenger?.label}>
              {center.messengerId
                ? (messenger?.channel ?? t('hc-channel-name-unavailable', 'Name unavailable'))
                : t('none', 'None')}
            </span>
          </RecordTableInlineCell>
        );
      },
    ),
    ...(domains
      ? [
          column('domain', t('domain', 'Domain'), IconWorldWww, 240, (center) => (
            <DomainCell center={center} />
          )),
        ]
      : []),
    column('forms', t('forms', 'Forms'), IconForms, 100, (center) => (
      <RecordTableInlineCell>{center.formIds.length}</RecordTableInlineCell>
    )),
    column('createdBy', t('created-by', 'Created by'), IconUser, 200, (center) => (
      <RecordTableInlineCell>
        <MemberLine id={center.createdBy} />
      </RecordTableInlineCell>
    )),
    column('createdAt', t('created-at', 'Created at'), IconCalendarPlus, 140, (center) => (
      <DateCell date={center.createdAt} />
    )),
  ];
};

/** What the list's filter bar offers; the API applies it (`helpCenters.ts`). */
const useFields = (domains: boolean): TListFilterField[] => {
  const { t } = useTranslation('frontline');

  return [
    { path: 'subject.title', label: t('title', 'Title'), type: 'text', icon: IconLetterCase },
    {
      path: 'subject.kbTopicId',
      label: t('kb-topic', 'Knowledge base topic'),
      type: 'select',
      icon: IconBook,
      options: useTopicOptions(),
    },
    ...(domains
      ? [
          {
            path: 'subject.hostname',
            label: t('domain', 'Domain'),
            type: 'text' as const,
            icon: IconWorldWww,
          },
        ]
      : []),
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

/** Deletes the selected help centers in one request. */
const BulkDelete = ({ selected, clear }: { selected: string[]; clear: () => void }) => {
  const { deleteCenters, isPending } = useDeleteHelpCenters();

  return <DeleteButton disabled={isPending} onClick={() => void deleteCenters(selected, clear)} />;
};

/**
 * Help centers, as core draws Contacts › Customers: the header with its New button, the filter
 * bar, then the table newest first and a page at a time. A help center opens in core's side
 * panel, and managers pick rows to delete them together.
 */
export const HelpCentersPage = () => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const manage = useCanManageHelpCenters();
  const list = useHelpCenters();
  const { rows: centers, totalCount, isPending, error } = list;
  const domains = Boolean(centers[0]?.domainsAvailable);
  const columns = useColumns(manage, domains);

  return (
    <PageContainer>
      <AppHeader icon={IconHelpCircle} app={{ label: t('help-centers', 'Help centers') }}>
        <CreateButton
          allowed={manage}
          label={t('create-help-center', 'Create help center')}
          onClick={() => openNew(HELP_CENTER_TYPE)}
        />
      </AppHeader>
      <ViewBar allLabel={t('all-help-centers', 'All help centers')}>
        <ListFilter
          id={LIST}
          fields={useFields(domains)}
          members={memberQueries}
          totalCount={totalCount}
        />
      </ViewBar>
      {error ? (
        <ListError error={error} />
      ) : !isPending && centers.length === 0 ? (
        <ListEmpty
          icon={<IconHelpCircle />}
          title={t('no-help-centers-yet', 'No help centers yet')}
          description={t(
            'help-centers-empty',
            "A help center publishes a knowledge base topic's articles for your customers.",
          )}
          action={
            manage && (
              // The header's button holds the C shortcut; this one only clicks.
              <Button onClick={() => openNew(HELP_CENTER_TYPE)}>
                {t('create-help-center', 'Create help center')}
              </Button>
            )
          }
        />
      ) : (
        <RecordTable.Provider
          tableId="frontline_help_centers"
          columns={columns}
          data={centers}
          stickyColumns={['more', 'checkbox', 'title']}
          className="m-3"
        >
          <PagedRows paging={list} count={centers.length} />
          {manage && (
            <SelectionBar>
              {(selected, clear) => <BulkDelete selected={selected} clear={clear} />}
            </SelectionBar>
          )}
        </RecordTable.Provider>
      )}
    </PageContainer>
  );
};

import { memberQueries } from '@erxes/core-contract/client';
import { IconPhone, IconUserCircle } from '@tabler/icons-react';
import { usePageCustomers } from '~/shared/customers.ts';
import { use } from 'react';
import {
  Button,
  customerTitle,
  ListFilter,
  PageContainer,
  RecordTable,
  type RecordTableColumnDef,
  RecordTableInlineCell,
  useOpenRecord,
  ViewBar,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { MemberChip, PersonAvatar, PageCustomers } from '~/shared/Person.tsx';
import { CALL_TYPE } from '~/plugin.ts';
import { ListEmpty, ListError } from '~/shared/List.tsx';
import { TextCell } from '~/shared/Records.tsx';
import { column as columnOf, DateCell, PagedRows } from '~/shared/Table.tsx';
import {
  CALL_ICONS,
  CallStatus,
  CallTags,
  DirectionIcon,
  queueLabel,
  useCallFields,
} from './CallFields.tsx';
import { CallBack } from './softphone/DialPad.tsx';
import { CallsHeader } from './CallsHeader.tsx';
import { conversationTags } from '@/inbox/queries.ts';
import { type Call, durationText, useCalls } from './queries.ts';

const LIST = 'frontline-calls';

const column = columnOf<Call>;

/**
 * Who called or was called, opening the call in core's side panel: the customer's name with
 * their phone after it, or the phone alone while core knows them by nothing more.
 */
export const CallName = ({ call }: { call: Call }) => {
  const { open } = useOpenRecord();
  const customer = use(PageCustomers)?.get(call.customerId);
  const title = customer ? customerTitle(customer) : '';
  const named = /\p{L}/u.test(title);
  const name = named ? title : call.customerPhone;

  return (
    <Button
      variant="ghost"
      className="min-w-0 justify-start"
      onClick={() => open({ contentType: CALL_TYPE, contentId: call.id })}
    >
      <DirectionIcon call={call} />
      {named && <PersonAvatar name={name} src={customer?.avatarUrl} size="lg" />}
      <span className="truncate">{name}</span>
      {named && <span className="text-muted-foreground">{call.customerPhone}</span>}
    </Button>
  );
};

/** Who called or was called, where it went, who answered, for how long and its tags. */
const useColumns = (): RecordTableColumnDef<Call>[] => {
  const { t } = useTranslation('frontline');

  return [
    column('customerPhone', t('customer', 'Customer'), IconUserCircle, 280, (call) => (
      <RecordTableInlineCell>
        <CallName call={call} />
      </RecordTableInlineCell>
    )),
    column('status', t('status', 'Status'), CALL_ICONS.status, 120, (call) => (
      <RecordTableInlineCell>
        <CallStatus {...call} />
      </RecordTableInlineCell>
    )),
    column('number', t('line', 'Line'), CALL_ICONS.number, 120, (call) => (
      <TextCell value={call.number} />
    )),
    column('queue', t('queue', 'Queue'), CALL_ICONS.queue, 180, (call) => (
      <TextCell value={queueLabel(call)} />
    )),
    column('extension', t('extension', 'Extension'), CALL_ICONS.extension, 115, (call) => (
      <TextCell value={call.extension} />
    )),
    column('answeredBy', t('answered-by', 'Answered by'), CALL_ICONS.answeredBy, 180, (call) => (
      <RecordTableInlineCell>
        {call.answeredBy && <MemberChip id={call.answeredBy} />}
      </RecordTableInlineCell>
    )),
    column('durationSec', t('duration', 'Duration'), CALL_ICONS.durationSec, 100, (call) => (
      <TextCell value={durationText(call.durationSec)} />
    )),
    column('startedAt', t('started-at', 'Started at'), CALL_ICONS.startedAt, 140, (call) => (
      <DateCell date={call.startedAt} />
    )),
    column('callBack', '', IconPhone, 200, (call) => (
      <RecordTableInlineCell>
        <CallBack callback={call} />
      </RecordTableInlineCell>
    )),
    column('tagIds', t('tags', 'Tags'), CALL_ICONS.tagIds, 200, (call) => <CallTags call={call} />),
  ];
};

/**
 * Every call of the member's channels, newest first, under core's list bar: the filter (`F`) on
 * each field the old call history showed. A call opens in core's side panel, beside its inbox
 * conversation; a PBX or CallPro event refreshes the list as it happens.
 */
export const CallHistoryPage = () => {
  const { t } = useTranslation('frontline');
  const list = useCalls();
  const { rows: calls, totalCount, isPending, error } = list;
  const fields = useCallFields();
  const columns = useColumns();

  const customers = usePageCustomers(
    list.data?.pages.map((page) => page.calls.map((row) => row.customerId)),
  );

  return (
    <PageContainer>
      <CallsHeader levels={[{ label: t('call-history', 'Call history') }]} />
      <ViewBar allLabel={t('all-calls', 'All calls')}>
        <ListFilter
          id={LIST}
          fields={fields}
          members={memberQueries}
          tags={conversationTags}
          totalCount={totalCount}
        />
      </ViewBar>
      {error ? (
        <ListError error={error} />
      ) : !isPending && calls.length === 0 ? (
        <ListEmpty
          icon={<IconPhone />}
          title={t('no-calls-yet', 'No calls yet')}
          description={t(
            'no-calls-description',
            'Calls to and from your PBX or CallPro line show here as they happen.',
          )}
        />
      ) : (
        <RecordTable.Provider
          tableId="frontline_calls"
          columns={columns}
          data={calls}
          stickyColumns={['customerPhone']}
          className="m-3"
        >
          <PageCustomers value={customers}>
            <PagedRows paging={list} count={calls.length} />
          </PageCustomers>
        </RecordTable.Provider>
      )}
    </PageContainer>
  );
};

import { usePageCustomers } from '~/shared/customers.ts';
import { PageCustomers } from '~/shared/Person.tsx';
import { IconPhone, IconPhoneCall, IconRepeat, IconUserCircle } from '@tabler/icons-react';
import {
  Button,
  ListFilter,
  ListFilterEmpty,
  PageContainer,
  RecordTable,
  type RecordTableColumnDef,
  RecordTableInlineCell,
  ViewBar,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ListEmpty, ListError } from '~/shared/List.tsx';
import { TextCell } from '~/shared/Records.tsx';
import { column as columnOf, DateCell, PagedRows } from '~/shared/Table.tsx';
import { conversationTags } from '@/inbox/queries.ts';
import { CALL_ICONS, queueLabel, useCallbackFields } from './CallFields.tsx';
import { CallName } from './CallHistoryPage.tsx';
import { CallsHeader } from './CallsHeader.tsx';
import { type Callback, PHONE_PATH, useCallbacks } from './queries.ts';
import { dialOn, useLivePhone } from './softphone/live.ts';

const LIST = 'frontline-callbacks';

const column = columnOf<Callback>;

/**
 * Calls the caller back on the line they rang, then opens the Phone page with the call. Only a
 * member with a softphone on that line can.
 */
const CallBack = ({ callback }: { callback: Callback }) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const live = useLivePhone();
  const onLine = live?.lines.some((line) => line.accountId === callback.accountId) ?? false;

  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={!onLine || Boolean(live?.phone.call)}
      aria-label={t('call-back-number', 'Call back {{number}}', {
        number: callback.customerPhone,
      })}
      onClick={() => {
        dialOn({ accountId: callback.accountId, number: callback.customerPhone });
        void navigate(PHONE_PATH);
      }}
    >
      <IconPhoneCall />
      {t('call-back', 'Call back')}
    </Button>
  );
};

/** Who rang, how often since anyone talked to them, when last, on which line, and Call back. */
const useColumns = (): RecordTableColumnDef<Callback>[] => {
  const { t } = useTranslation('frontline');

  return [
    column('customerPhone', t('customer', 'Customer'), IconUserCircle, 280, (callback) => (
      <RecordTableInlineCell>
        <CallName call={callback} />
      </RecordTableInlineCell>
    )),
    column('missedCount', t('missed-times', 'Missed'), IconRepeat, 90, (callback) => (
      <TextCell value={String(callback.missedCount)} />
    )),
    column('startedAt', t('last-rang', 'Last rang'), CALL_ICONS.startedAt, 140, (callback) => (
      <DateCell date={callback.startedAt} />
    )),
    column('number', t('line', 'Line'), CALL_ICONS.number, 120, (callback) => (
      <TextCell value={callback.number} />
    )),
    column('queue', t('queue', 'Queue'), CALL_ICONS.queue, 160, (callback) => (
      <TextCell value={queueLabel(callback)} />
    )),
    column('callBack', '', IconPhone, 130, (callback) => (
      <RecordTableInlineCell>
        <CallBack callback={callback} />
      </RecordTableInlineCell>
    )),
  ];
};

/**
 * The callers the member's channels missed and nobody has talked to since, newest first, one row
 * a caller, under core's list bar: the filter (`F`) on the queue, line, channel and the rest of
 * the latest missed call. Calling back and talking takes them off; ringing unanswered again moves
 * them up.
 */
export const CallbacksPage = () => {
  const { t } = useTranslation('frontline');
  const list = useCallbacks();
  const { rows, totalCount, isPending, error } = list;
  const fields = useCallbackFields();
  const columns = useColumns();

  const customers = usePageCustomers(
    list.data?.pages.map((page) => page.calls.map((row) => row.customerId)),
  );

  return (
    <PageContainer>
      <CallsHeader levels={[{ label: t('callbacks', 'Callbacks') }]} />
      <ViewBar allLabel={t('all-callbacks', 'All callbacks')}>
        <ListFilter id={LIST} fields={fields} tags={conversationTags} totalCount={totalCount} />
      </ViewBar>
      {error ? (
        <ListError error={error} />
      ) : !isPending && rows.length === 0 ? (
        <ListFilterEmpty
          records={t('callbacks-records', 'callbacks')}
          fallback={
            <ListEmpty
              icon={<IconPhoneCall />}
              title={t('no-callbacks', 'Nobody to call back')}
              description={t(
                'no-callbacks-description',
                'Callers your channels missed show here until someone talks to them.',
              )}
            />
          }
        />
      ) : (
        <RecordTable.Provider
          tableId="frontline_callbacks"
          columns={columns}
          data={rows}
          stickyColumns={['customerPhone']}
          className="m-3"
        >
          <PageCustomers value={customers}>
            <PagedRows paging={list} count={rows.length} />
          </PageCustomers>
        </RecordTable.Provider>
      )}
    </PageContainer>
  );
};

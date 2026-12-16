import { usePageCustomers } from '~/shared/customers.ts';
import { PageCustomers } from '~/shared/Person.tsx';
import { IconPhone, IconPhoneCall, IconRepeat, IconUserCircle } from '@tabler/icons-react';
import {
  ListFilter,
  ListFilterEmpty,
  PageContainer,
  RecordTable,
  type RecordTableColumnDef,
  RecordTableInlineCell,
  ViewBar,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';

import { ListEmpty, ListError } from '~/shared/List.tsx';
import { TextCell } from '~/shared/Records.tsx';
import { column as columnOf, DateCell, PagedRows } from '~/shared/Table.tsx';
import { conversationTags } from '@/inbox/queries.ts';
import { CALL_ICONS, queueLabel, useCallbackFields } from './CallFields.tsx';
import { CallName } from './CallHistoryPage.tsx';
import { CallsHeader } from './CallsHeader.tsx';
import { type Callback, useCallbacks } from './queries.ts';
import { CallBack } from './softphone/DialPad.tsx';

import { RecordingPlayer } from './RecordingPlayer.tsx';

const LIST = 'frontline-callbacks';

const column = columnOf<Callback>;

/** Who rang, how often since anyone talked to them, when last, on which line, and Call back. */
const useColumns = (): RecordTableColumnDef<Callback>[] => {
  const { t } = useTranslation('frontline');

  return [
    column('customerPhone', t('customer', 'Customer'), IconUserCircle, 210, (callback) => (
      <RecordTableInlineCell>
        <CallName call={callback} />
      </RecordTableInlineCell>
    )),
    column('missedCount', t('missed-times', 'Missed'), IconRepeat, 90, (callback) => (
      <TextCell value={String(callback.missedCount)} />
    )),
    column(
      'waitingSince',
      t('callback-wait', 'Waiting since'),
      CALL_ICONS.startedAt,
      150,
      (callback) => <DateCell date={callback.waitingSince} />,
    ),
    column('callBack', '', IconPhone, 200, (callback) => (
      <RecordTableInlineCell>
        <CallBack callback={callback} />
      </RecordTableInlineCell>
    )),
    column('recording', t('voicemail', 'Voicemail'), IconPhoneCall, 240, (callback) =>
      callback.status === 'voicemail' ? <RecordingPlayer call={callback} /> : null,
    ),
    column('startedAt', t('last-rang', 'Last rang'), CALL_ICONS.startedAt, 140, (callback) => (
      <DateCell date={callback.startedAt} />
    )),
    column('number', t('line', 'Line'), CALL_ICONS.number, 120, (callback) => (
      <TextCell value={callback.number} />
    )),
    column('queue', t('queue', 'Queue'), CALL_ICONS.queue, 160, (callback) => (
      <TextCell value={queueLabel(callback)} />
    )),
  ];
};

/**
 * The callers the member's channels missed, most tries then oldest wait first, one row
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

import { orpc as core } from '@erxes/core-contract/client';
import { useQuery } from '@tanstack/react-query';
import { IconPlugConnectedX } from '@tabler/icons-react';
import { Alert, Button, customerTitle, Input, Tabs, useFormat } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDebounce } from 'use-debounce';
import { orpc } from '~/orpc.ts';
import { useCan } from '~/shared/permissions.ts';
import { SEARCH_PAUSE_MS } from '~/shared/Pickers.tsx';
import { CallName } from '@/calls/CallHistoryPage.tsx';
import { CallStatus } from '@/calls/CallFields.tsx';
import { durationText, type Call } from '@/calls/queries.ts';
import { CallNote } from './CallNote.tsx';
import { CallBack, Dialer } from './DialPad.tsx';
import type { Phone } from './useSip.ts';

const Recent = () => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const can = useCan();
  const [note, setNote] = useState<Call>();
  const calls = useQuery(orpc.calls.list.queryOptions({ input: { limit: 10 } }));

  if (note)
    return (
      <CallNote
        callId={note.id}
        tagIds={note.tagIds}
        conversationId={note.conversationId}
        customerId={note.customerId}
        customerPhone={note.customerPhone}
        caller={null}
        onClose={() => setNote(undefined)}
      />
    );

  if (calls.error) return <p role="alert">{calls.error.message}</p>;

  if (!calls.data?.calls.length) return calls.isPending ? null : t('no-calls-yet', 'No calls yet');

  return calls.data.calls.map((call) => (
    <div key={call.id} className="flex flex-col items-start gap-1 border-b py-2 text-xs">
      <CallName call={call} />
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
        <CallStatus {...call} />
        {call.number} · {format.dateTime(call.startedAt)} {durationText(call.durationSec)}
      </div>
      <div className="flex flex-wrap gap-1">
        <CallBack callback={call} />
        {can('inboxView') && (
          <Button variant="ghost" size="sm" onClick={() => setNote(call)}>
            {t('add-note', 'Add note')}
          </Button>
        )}
      </div>
    </div>
  ));
};

const Contacts = ({ phone }: { phone: Phone }) => {
  const { t } = useTranslation('frontline');
  const [search, setSearch] = useState('');
  const [asked] = useDebounce(search, SEARCH_PAUSE_MS);

  const customers = useQuery(
    core.customers.list.queryOptions({ input: { search: asked, limit: 30 } }),
  );

  const contacts = customers.data?.data.filter((row) => row.primaryPhone);

  return (
    <>
      <Input
        aria-label={t('contacts', 'Contacts')}
        placeholder={t('search', 'Search')}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {customers.error?.message}
      {contacts?.length === 0 && t('no-matching-phone', 'No contacts with a phone number')}
      {contacts?.map((row) => (
        <Button
          key={row.id}
          className="w-full justify-between"
          variant="ghost"
          disabled={phone.status !== 'ready'}
          onClick={() => phone.dial(row.primaryPhone ?? '')}
        >
          <span className="truncate">{customerTitle(row)}</span>
          {row.primaryPhone}
        </Button>
      ))}
    </>
  );
};

export const QuickDial = ({ phone }: { phone: Phone }) => {
  const { t } = useTranslation('frontline');

  return (
    <div className="flex flex-col gap-3">
      {phone.status === 'offline' && (
        <Alert variant="warning">
          <IconPlugConnectedX />
          <Alert.Description>
            {t('line-offline-hint', 'Line offline. Check your connection and SIP settings.')}
          </Alert.Description>
        </Alert>
      )}
      <Tabs defaultValue="keypad">
        <Tabs.List>
          <Tabs.Trigger value="recent" size="sm" className="flex-1">
            {t('recent-calls', 'Recent calls')}
          </Tabs.Trigger>
          <Tabs.Trigger value="keypad" size="sm" className="flex-1">
            {t('keypad', 'Keypad')}
          </Tabs.Trigger>
          <Tabs.Trigger value="contacts" size="sm" className="flex-1">
            {t('contacts', 'Contacts')}
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="recent" className="mt-3 max-h-96 overflow-y-auto">
          <Recent />
        </Tabs.Content>
        <Tabs.Content value="keypad" className="mt-3">
          <Dialer status={phone.status} onDial={phone.dial} />
        </Tabs.Content>
        <Tabs.Content value="contacts" className="mt-3 max-h-96 overflow-y-auto">
          <div className="flex flex-col gap-1">
            <Contacts phone={phone} />
          </div>
        </Tabs.Content>
      </Tabs>
    </div>
  );
};

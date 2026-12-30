import { IconClock, IconHash, IconChecklist, IconPlugConnected } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  PanelSection,
  Skeleton,
  Spinner,
  type TRelationTabProps,
  useFormat,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { InfoRow, PanelError, PanelNote } from '~/shared/Panel.tsx';
import { type Conversation, useVisitor } from './queries.ts';

type Row = Awaited<ReturnType<typeof orpc.trackedValues.list.call>>[number];

const useTrackedValues = (recordType: Row['recordType'], recordIds: string[]) =>
  useQuery({
    ...orpc.trackedValues.list.queryOptions({ input: { recordType, recordIds } }),
    enabled: recordIds.length > 0,
  });

/** One tracked value as text: a date in the member's language, anything else as it was sent. */
const useShown = () => {
  const format = useFormat();

  return (row: Row) => (row.dateValue ? format.date(row.dateValue) : row.stringValue);
};

const Values = ({ rows }: { rows: Row[] }) => {
  const shown = useShown();

  return rows.map((row) => (
    <InfoRow
      key={`${row.recordId}:${row.key}`}
      icon={IconChecklist}
      label={row.key}
      empty={!shown(row)}
    >
      <span className="truncate" title={row.stringValue ?? undefined}>
        {shown(row)}
      </span>
    </InfoRow>
  ));
};

type Visitor = Awaited<ReturnType<typeof orpc.trackedValues.visitor.call>>;

/** The messenger's facts on the visitor, above the values as the old Tracked data had them. */
const VisitorRows = ({ visitor }: { visitor: NonNullable<Visitor> }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  return (
    <>
      <InfoRow icon={IconPlugConnected} label={t('status', 'Status')}>
        {visitor.isOnline ? (
          <Badge variant="success">{t('online', 'Online')}</Badge>
        ) : (
          <Badge variant="secondary">{t('offline', 'Offline')}</Badge>
        )}
      </InfoRow>
      <InfoRow icon={IconClock} label={t('last-online', 'Last online')}>
        {format.dateTime(visitor.lastSeenAt)}
      </InfoRow>
      <InfoRow icon={IconHash} label={t('session-count', 'Session count')}>
        {visitor.sessionCount}
      </InfoRow>
    </>
  );
};

/** The visitor's facts and the values, or that there are none yet. */
const Tracked = ({ visitor, rows }: { visitor: Visitor | undefined; rows: Row[] }) => {
  const { t } = useTranslation('frontline');

  if (!visitor && !rows.length)
    return <PanelNote>{t('no-tracked-data-yet', 'No tracked data yet')}</PanelNote>;

  return (
    <>
      {visitor && <VisitorRows visitor={visitor} />}
      <Values rows={rows} />
    </>
  );
};

/** What the messenger and the website tracked on a conversation's customer, in the inbox's panel. */
export const TrackedValuesSection = ({
  conversation,
}: {
  conversation: Pick<Conversation, 'id' | 'customerId'>;
}) => {
  const { t } = useTranslation('frontline');
  const visitor = useVisitor(conversation);
  const query = useTrackedValues('customer', [conversation.customerId]);

  return (
    <PanelSection title={t('tracked-data', 'Tracked data')}>
      {query.isPending && <Skeleton className="h-6 w-full" />}
      {query.error && <PanelError bare>{query.error.message}</PanelError>}
      {query.isSuccess && <Tracked visitor={visitor} rows={query.data} />}
    </PanelSection>
  );
};

/**
 * The Tracking tab on a customer's or company's panel: a customer's messenger visits, and
 * what websites told the messenger about them under keys that are no field.
 */
export const TrackedValuesTab = ({ contentType, customerIds, companyIds }: TRelationTabProps) => {
  const { t } = useTranslation('frontline');
  const company = contentType === 'core:company';
  const customerId = company ? undefined : customerIds[0];

  const visitor = useQuery({
    ...orpc.trackedValues.visitor.queryOptions({ input: { customerId: customerId ?? '' } }),
    enabled: Boolean(customerId),
  });

  const values = useTrackedValues(
    company ? 'company' : 'customer',
    company ? companyIds : customerIds,
  );

  if (values.isLoading || visitor.isLoading) return <Spinner area="lg" />;

  const error = values.error ?? visitor.error;

  if (error) return <PanelError>{error.message}</PanelError>;

  return (
    <PanelSection title={t('tracked-data', 'Tracked data')}>
      <Tracked visitor={visitor.data} rows={values.data ?? []} />
    </PanelSection>
  );
};

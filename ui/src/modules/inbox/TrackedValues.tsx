import { IconListDetails } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Empty, PanelSection, Spinner, type TRelationTabProps, useFormat } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { InfoRow } from '~/shared/Panel.tsx';

type Row = Awaited<ReturnType<typeof orpc.trackedValues.list.call>>[number];

const useTrackedValues = (recordType: Row['recordType'], recordIds: string[]) =>
  useQuery({
    ...orpc.trackedValues.list.queryOptions({ input: { recordType, recordIds } }),
    enabled: recordIds.length > 0,
  });

/** One tracked value as text: a date in the member's language, anything else as it was sent. */
const useShown = () => {
  const format = useFormat();

  return (row: Row) => (row.dateValue ? format.date(row.dateValue) : (row.stringValue ?? '—'));
};

const Values = ({ rows }: { rows: Row[] }) => {
  const shown = useShown();

  return rows.map((row) => (
    <InfoRow key={`${row.recordId}:${row.key}`} icon={IconListDetails} label={row.key}>
      <span className="truncate" title={row.stringValue ?? undefined}>
        {shown(row)}
      </span>
    </InfoRow>
  ));
};

/** What the website tracked on a conversation's customer, in the inbox's panel; none, nothing. */
export const TrackedValuesSection = ({ customerId }: { customerId: string }) => {
  const { t } = useTranslation('frontline');
  const { data } = useTrackedValues('customer', [customerId]);

  if (!data?.length) return null;

  return (
    <PanelSection title={t('tracked-data', 'Tracked data')} icon={IconListDetails}>
      <Values rows={data} />
    </PanelSection>
  );
};

/**
 * The Tracked data tab on a customer's or company's panel: what websites told the messenger
 * about them under keys that are no field.
 */
export const TrackedValuesTab = ({ contentType, customerIds, companyIds }: TRelationTabProps) => {
  const { t } = useTranslation('frontline');
  const company = contentType === 'core:company';

  const values = useTrackedValues(
    company ? 'company' : 'customer',
    company ? companyIds : customerIds,
  );

  if (values.isLoading) return <Spinner area="lg" />;

  if (values.error)
    return <p className="m-3 text-xs text-destructive-text">{values.error.message}</p>;

  if (!values.data?.length)
    return (
      <Empty variant="outline" className="m-3">
        <Empty.Header>
          <Empty.Media>
            <IconListDetails />
          </Empty.Media>
          <Empty.Title>{t('no-tracked-data', 'No tracked data')}</Empty.Title>
        </Empty.Header>
      </Empty>
    );

  return (
    <div className="flex flex-col p-2">
      <Values rows={values.data} />
    </div>
  );
};

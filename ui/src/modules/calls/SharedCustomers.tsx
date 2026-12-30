import { IconCheck } from '@tabler/icons-react';
import { Button, PanelSection } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { ContactChip } from '~/shared/Person.tsx';
import { type Call, useSetCallCustomer } from './queries.ts';
import { PanelNote } from '~/shared/Panel.tsx';

/**
 * The customers who share the caller's number, as the old CallPro inbox asked: the call is with
 * the checked one, and picking another moves the call and its conversation to them.
 */
export const SharedCustomers = ({ call }: { call: Call }) => {
  const { t } = useTranslation('frontline');
  const pick = useSetCallCustomer();

  if (call.sharedCustomerIds.length < 2) return null;

  return (
    <PanelSection title={t('shared-number', 'Customers with this number')}>
      <PanelNote>
        {t('shared-number-hint', 'Confirm or switch who {{phone}} is', {
          phone: call.customerPhone,
        })}
      </PanelNote>
      <ul className="flex flex-col" aria-label={t('shared-number', 'Customers with this number')}>
        {call.sharedCustomerIds.map((customerId) => (
          <li key={customerId} className="flex min-h-11 items-center gap-2">
            <ContactChip contentId={customerId} placeholder={call.customerPhone} />
            {customerId === call.customerId ? (
              <IconCheck
                className="ml-auto size-4 text-primary"
                aria-label={t('this-call', 'This call')}
              />
            ) : (
              <Button
                variant="outline"
                className="ml-auto"
                disabled={pick.isPending}
                onClick={() => pick.mutate({ id: call.id, customerId })}
              >
                {t('pick', 'Pick')}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </PanelSection>
  );
};

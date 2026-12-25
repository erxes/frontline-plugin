import { IconListNumbers, IconPlugConnected } from '@tabler/icons-react';
import { PanelSection } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { InfoRow } from '~/shared/Panel.tsx';
import type { Account } from './useIntegrations.ts';

export const WhatsAppDetails = ({ data }: { data: Account }) => {
  const { t } = useTranslation('frontline');

  return (
    <PanelSection title={t('kind-whatsapp', 'WhatsApp Business')}>
      <InfoRow icon={IconListNumbers} label={t('wa-number', 'WhatsApp number')}>
        {String(data.config.displayPhoneNumber)} · {data.externalId}
      </InfoRow>
      <InfoRow icon={IconPlugConnected} label={t('wa-business', 'Business account')}>
        {String(data.config.businessName)} · {String(data.config.wabaId)}
      </InfoRow>
      {data.error && (
        <p role="alert" className="p-3 text-xs text-destructive-text">
          {data.error}
        </p>
      )}
    </PanelSection>
  );
};

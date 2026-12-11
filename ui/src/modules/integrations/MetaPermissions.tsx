import { IconAlertTriangle, IconLockCheck } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Badge, buttonVariants, PanelSection } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { InfoRow } from '~/shared/Panel.tsx';

export const MetaPermissions = ({ account }: { account: { id: string } }) => {
  const { t } = useTranslation('frontline');

  const found = useQuery(
    orpc.integrations.meta.permissions.queryOptions({ input: { accountId: account.id } }),
  ).data;

  if (!found) return null;

  return (
    <PanelSection title={t('private-replies', 'Private replies')}>
      <InfoRow icon={IconLockCheck} label={t('permissions', 'Permissions')}>
        <Badge variant={found.canPrivateReply ? 'success' : 'destructive'}>
          {found.canPrivateReply ? t('ready', 'Ready') : t('reconnect-needed', 'Reconnect needed')}
        </Badge>
        {found.needsReconnect && (
          <Link
            to={found.reconnectPath}
            className={buttonVariants({ variant: 'ghost', size: 'sm' })}
          >
            {t('reconnect', 'Reconnect')}
          </Link>
        )}
      </InfoRow>
      {found.reason && (
        <InfoRow icon={IconAlertTriangle} label={t('reason', 'Reason')}>
          <span className="break-words">{found.reason}</span>
        </InfoRow>
      )}
    </PanelSection>
  );
};

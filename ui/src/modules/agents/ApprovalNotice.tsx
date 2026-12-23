import { IconAlertTriangle } from '@tabler/icons-react';
import { Alert, buttonVariants, usePermissionCheck } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useNeedsApproval } from './queries.ts';

/** Core's page where the owner approves what a plugin may do. */
const PLUGINS_PATH = '/settings/plugins';

/** Says agents stay silent until the owner lets Frontline run them; nothing once they did. */
export const ApprovalNotice = ({ className }: { className?: string }) => {
  const { t } = useTranslation('frontline');
  const { hasActionPermission } = usePermissionCheck();

  if (!useNeedsApproval()) return null;

  return (
    <Alert variant="warning" className={className}>
      <IconAlertTriangle />
      <Alert.Title>{t('agents-need-approval', 'The owner must approve AI agents')}</Alert.Title>
      {hasActionPermission('plugins.manage') && (
        <Alert.Description>
          <Link to={PLUGINS_PATH} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            {t('agents-approve', 'Approve')}
          </Link>
        </Alert.Description>
      )}
    </Alert>
  );
};

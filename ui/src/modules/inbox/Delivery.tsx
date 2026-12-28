import { IconAlertTriangle, IconClock, IconRefresh } from '@tabler/icons-react';
import { Button } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useIsSupport } from '~/shared/support.ts';
import { useRetryMessage } from './changes.ts';
import type { Message } from './queries.ts';

/**
 * Under each of the team's replies that hasn't reached the customer: on its way while its
 * provider is asked, or not delivered, with a button that sends it again.
 */
export const Delivery = ({
  messageId,
  status,
  kind,
  onRetried,
}: {
  messageId: string;
  status: Message['deliveryStatus'];
  kind: string;
  /** Refetches what shows the message besides its conversation. */
  onRetried?: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const retry = useRetryMessage();
  const support = useIsSupport();

  if (status === 'queued' || status === 'sending')
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <IconClock className="size-3" aria-hidden />
        {t('sending', 'Sending')}
      </span>
    );

  if (kind === 'whatsapp' && status && status !== 'failed')
    return (
      <span className="text-xs text-muted-foreground">
        {
          {
            sent: t('wa-sent', 'Sent'),
            delivered: t('wa-delivered', 'Delivered'),
            read: t('wa-read', 'Read'),
          }[status]
        }
      </span>
    );

  if (status !== 'failed') return null;

  return (
    <span className="flex items-center gap-1 text-xs text-destructive-text">
      <IconAlertTriangle className="size-3" aria-hidden />
      {t('not-delivered', 'Not delivered')}
      {!support && (
        <Button
          variant="ghost"
          size="xs"
          disabled={retry.isPending}
          onClick={() => retry.mutate({ id: messageId }, { onSuccess: onRetried })}
        >
          <IconRefresh />
          {t('send-again', 'Send again')}
        </Button>
      )}
    </span>
  );
};

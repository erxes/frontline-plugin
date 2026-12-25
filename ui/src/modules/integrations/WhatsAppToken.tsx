import { IconBuilding, IconKey } from '@tabler/icons-react';
import { Input, PanelFormLayout, PanelFormRow, textOf } from 'erxes-ui';
import type { SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { useSignup } from './useSignup.ts';

/** For the numbers of the business that owns the Meta app, which signup cannot onboard. */
export const TokenForm = ({
  signup: { submitToken, finish },
  onCancel,
}: {
  signup: ReturnType<typeof useSignup>;
  onCancel: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const waba = t('wa-waba-id', 'WABA ID');
  const label = t('wa-token', 'System user token');

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (finish.isPending) return;

    const form = new FormData(event.currentTarget);
    submitToken({ wabaId: textOf(form.get('wabaId')).trim(), token: textOf(form.get('token')) });
  };

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <PanelFormLayout
        onCancel={onCancel}
        saving={finish.isPending}
        saveLabel={t('wa-token-find', 'Find numbers')}
      >
        <PanelFormRow
          required
          label={waba}
          icon={IconBuilding}
          hint={t('wa-waba-hint', 'The WhatsApp Business Account ID shown in WhatsApp Manager.')}
        >
          <Input
            aria-label={waba}
            name="wabaId"
            inputMode="numeric"
            pattern="[0-9]{1,40}"
            autoComplete="off"
            required
          />
        </PanelFormRow>
        <PanelFormRow
          required
          label={label}
          icon={IconKey}
          hint={t(
            'wa-token-hint',
            'A token of a system user in your Meta business, generated for this server’s app with WhatsApp management and messaging access.',
          )}
        >
          <Input aria-label={label} name="token" type="password" autoComplete="off" required />
        </PanelFormRow>
        {finish.error && (
          <p role="alert" className="text-xs text-destructive-text">
            {finish.error.message}
          </p>
        )}
      </PanelFormLayout>
    </form>
  );
};

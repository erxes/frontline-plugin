import { IconBrandWhatsapp, IconBuilding, IconKey, IconPhone } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import {
  Button,
  buttonVariants,
  Input,
  PanelFormLayout,
  PanelFormRow,
  Select,
  type TRecordDraftProps,
  textOf,
} from 'erxes-ui';
import { type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIntegrationChange } from '@/inbox/queries.ts';
import { orpc } from '~/orpc.ts';
import { ChannelRow, useNewRecordChannel } from '~/shared/ChannelSelect.tsx';
import { integrationPage } from './keys.ts';
import { useSignup } from './useSignup.ts';
import { TokenForm } from './WhatsAppToken.tsx';

const api = orpc.integrations.whatsapp;

type Pending = Awaited<ReturnType<typeof api.finish.call>>;

const NumberFields = ({
  pending,
  selected,
  onChange,
}: {
  pending: Pending;
  selected: string;
  onChange: (id: string) => void;
}) => {
  const { t } = useTranslation('frontline');
  const phone = pending.phones.find((p) => p.id === selected);

  return (
    <>
      <PanelFormRow label={t('wa-business', 'Business account')} icon={IconBuilding}>
        <span className="text-sm">
          {pending.businessName} · {pending.wabaId}
        </span>
      </PanelFormRow>
      <PanelFormRow required label={t('wa-number', 'WhatsApp number')} icon={IconPhone}>
        <Select
          value={selected}
          onValueChange={(value) => typeof value === 'string' && onChange(value)}
        >
          <Select.Trigger aria-label={t('wa-number', 'WhatsApp number')}>
            <Select.Value>{phone?.display_phone_number}</Select.Value>
          </Select.Trigger>
          <Select.Content>
            {pending.phones.map((item) => (
              <Select.Item key={item.id} value={item.id}>
                {item.display_phone_number} {item.verified_name}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </PanelFormRow>
      {phone && (
        <PanelFormRow label={t('wa-phone-status', 'Number status')} icon={IconPhone}>
          <span className="text-sm">
            {phone.status} · {phone.id}
          </span>
        </PanelFormRow>
      )}
      {phone && phone.status !== 'CONNECTED' && (
        <PanelFormRow
          required
          label={t('wa-pin', 'Registration PIN')}
          icon={IconKey}
          hint={t(
            'wa-pin-hint',
            'Enter this number’s six-digit PIN. If it has none, choose one and keep it safe. We never save it.',
          )}
        >
          <Input
            key={phone.id}
            aria-label={t('wa-pin', 'Registration PIN')}
            name="pin"
            type="password"
            autoComplete="off"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            required
          />
        </PanelFormRow>
      )}
    </>
  );
};

const SecureSitePrompt = ({
  secureSite,
  onCancel,
}: Pick<TRecordDraftProps, 'onCancel'> & { secureSite: string }) => {
  const { t } = useTranslation('frontline');

  return (
    <div className="flex flex-col gap-3 p-4">
      <p className="text-sm">
        {t(
          'wa-secure-site',
          'Continue on the HTTPS site to open Meta signup. Sign in to erxes there and select Connect.',
        )}
      </p>
      <a
        className={buttonVariants()}
        href={new URL(integrationPage('whatsapp'), secureSite).href}
        rel="noreferrer"
      >
        <IconBrandWhatsapp />
        {t('wa-open-https', 'Open WhatsApp setup over HTTPS')}
      </a>
      <Button type="button" variant="ghost" onClick={onCancel}>
        {t('cancel', 'Cancel')}
      </Button>
    </div>
  );
};

const SignupPrompt = ({
  signup: { open, secureSite, popup, copy, finish, ready, waiting, error },
  onCancel,
  onToken,
}: Pick<TRecordDraftProps, 'onCancel'> & {
  signup: ReturnType<typeof useSignup>;
  onToken: () => void;
}) => {
  const { t } = useTranslation('frontline');

  if (secureSite) return <SecureSitePrompt secureSite={secureSite} onCancel={onCancel} />;

  return (
    <div className="flex flex-col gap-3 p-4">
      <p className="text-sm">
        {popup
          ? t(
              'wa-local',
              'Keep erxes open. In the secure window, select Continue with Meta to sign in to Facebook.',
            )
          : copy.description}
      </p>
      {ready && !popup && window.location.protocol !== 'https:' && (
        <p role="note" className="text-sm text-muted-foreground">
          {t(
            'wa-https',
            'Open erxes over HTTPS. Meta may block signup on HTTP, including localhost.',
          )}
        </p>
      )}
      <Button type="button" disabled={!ready || finish.isPending} onClick={() => void open()}>
        <IconBrandWhatsapp />
        {finish.isPending
          ? t('wa-checking', 'Checking your WhatsApp account…')
          : popup
            ? waiting
              ? t('wa-reopen-secure', 'Reopen secure signup')
              : t('wa-open-secure', 'Open secure signup')
            : waiting
              ? copy.reopen
              : !ready && !error
                ? copy.loading
                : copy.open}
      </Button>
      {waiting && (
        <output className="text-sm text-muted-foreground">
          {popup
            ? t(
                'wa-local-wait',
                'Complete signup in the other window. Your WhatsApp numbers will appear here.',
              )
            : copy.help}
        </output>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
      <Button type="button" variant="outline" onClick={onToken}>
        <IconKey />
        {t('wa-token-connect', 'Connect with a system user token')}
      </Button>
      <Button variant="ghost" onClick={onCancel}>
        {t('cancel', 'Cancel')}
      </Button>
    </div>
  );
};

export const WhatsAppNew = ({ defaults, onCancel, onCreated }: TRecordDraftProps) => {
  const { t } = useTranslation('frontline');
  const signup = useSignup();
  const { finish } = signup;
  const [picked, pick] = useState('');
  const [byToken, setByToken] = useState(false);
  const [channel, setChannel] = useState(() => textOf(defaults.channelId));
  const channelId = useNewRecordChannel(channel);
  const reconnectId = textOf(defaults.reconnectId) || undefined;
  const { onSuccess } = useIntegrationChange();
  const pending = finish.data?.pending;
  const selected = picked || finish.data?.selected || '';

  const connect = useMutation({
    mutationFn: async (form: HTMLFormElement) =>
      api.connect.call({
        id: pending?.id ?? '',
        phoneNumberId: selected,
        channelId: reconnectId ? undefined : channelId || undefined,
        reconnectId,
        pin: textOf(new FormData(form).get('pin')) || undefined,
      }),
    gcTime: 0,
    onSuccess: (account) => {
      onSuccess();
      onCreated(account.id);
    },
  });

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (pending && !connect.isPending) connect.mutate(event.currentTarget);
  };

  if (!pending)
    return byToken ? (
      <TokenForm signup={signup} onCancel={() => setByToken(false)} />
    ) : (
      <SignupPrompt
        signup={signup}
        onCancel={onCancel}
        onToken={() => {
          finish.reset();
          setByToken(true);
        }}
      />
    );

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <PanelFormLayout
        onCancel={onCancel}
        saving={connect.isPending}
        saveLabel={t('connect', 'Connect')}
      >
        <NumberFields pending={pending} selected={selected} onChange={pick} />
        {!reconnectId && (
          <ChannelRow
            value={channelId}
            onChange={setChannel}
            missing={t('wa-channel', 'Create a channel to receive messages.')}
          />
        )}
        {connect.error && (
          <p role="alert" className="text-xs text-destructive-text">
            {connect.error.message}
          </p>
        )}
      </PanelFormLayout>
    </form>
  );
};

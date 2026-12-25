import { IconAlertTriangle, IconPlugConnected } from '@tabler/icons-react';
import { Alert, Badge, Button, Form, Select, useConfirm } from 'erxes-ui';
import { useFormContext, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { InfoTip } from './InfoTip.tsx';
import { usePortalHealth, usePortals } from './portals.ts';
import type { AgentFields } from './queries.ts';
import { portalFor, type Starter, starterOf, useStarters } from './starters.ts';

/** The Select's value for no portal. */
const NONE = 'none';

/**
 * The starter the form's words began from, and whether it sells without a portal to read live
 * prices and availability from.
 */
const useJob = () => {
  const { control } = useFormContext<AgentFields>();
  const [instructions, portalId] = useWatch({ control, name: ['instructions', 'portalId'] });
  const starter = starterOf(useStarters(), instructions);

  return { starter, blind: Boolean(starter?.portal) && !portalId };
};

/**
 * Buttons that fill the form in, and pick the portal a starter that sells reads from; words the
 * member typed are asked about first.
 */
const Starters = () => {
  const { t } = useTranslation('frontline');
  const { confirm } = useConfirm();
  const { getValues, setValue } = useFormContext<AgentFields>();
  const starters = useStarters();
  const portals = usePortals();

  const start = async (starter: Starter) => {
    const typed = getValues('instructions').trim();

    if (typed && !starters.some((one) => one.instructions.trim() === typed))
      await confirm({ message: t('agent-starter-confirm', 'Replace your instructions?') });

    const dirty = { shouldDirty: true, shouldValidate: true };
    const portal = portalFor(starter, portals);

    setValue('name', starter.name, dirty);
    setValue('instructions', starter.instructions, dirty);

    if (portal) setValue('portalId', portal.id, dirty);
  };

  return (
    <fieldset
      aria-label={t('agent-starters', 'Start from')}
      className="flex flex-wrap items-center gap-2"
    >
      {starters.map((starter) => (
        <Button
          key={starter.key}
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void start(starter)}
        >
          <starter.icon />
          {starter.title}
        </Button>
      ))}
    </fieldset>
  );
};

/** The portal whose customers it sells to: a store, hotel or tour site. */
const PortalField = () => {
  const { t } = useTranslation('frontline');
  const { setValue, control } = useFormContext<AgentFields>();
  const portalId = useWatch({ control, name: 'portalId' });
  const portals = usePortals();
  const label = t('agent-portal', 'Business app');
  const picked = portals.find((portal) => portal.id === portalId);

  return (
    <Form.Item>
      <span className="flex h-5 items-center gap-1">
        <Form.Label>{label}</Form.Label>
        <InfoTip
          label={t(
            'agent-portal-tip',
            'The store, hotel or tour portal it reads prices and availability from, and where it shows signed-in customers their own orders and bookings',
          )}
        />
      </span>
      <Select
        value={portalId ?? NONE}
        onValueChange={(next) =>
          setValue('portalId', typeof next === 'string' && next !== NONE ? next : null, {
            shouldDirty: true,
          })
        }
      >
        <Select.Trigger aria-label={label}>
          <Select.Value>{picked?.name ?? portalId ?? t('none', 'None')}</Select.Value>
        </Select.Trigger>
        <Select.Content>
          <Select.Item value={NONE}>{t('none', 'None')}</Select.Item>
          {portalId && !picked && <Select.Item value={portalId}>{portalId}</Select.Item>}
          {portals.map((portal) => (
            <Select.Item key={portal.id} value={portal.id}>
              {portal.name}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
    </Form.Item>
  );
};

/** Why the agent can't read from the picked portal, and what to do about it. */
const Disconnected = ({ title, fix }: { title: string; fix: string }) => {
  const { t } = useTranslation('frontline');

  return (
    <Alert variant="warning">
      <IconAlertTriangle />
      <Alert.Title>{title}</Alert.Title>
      <Alert.Description className="wrap-anywhere">
        {t(
          'agent-portal-broken',
          'The agent can’t read live prices, availability or customers’ orders.',
        )}{' '}
        {fix}
      </Alert.Description>
    </Alert>
  );
};

/** Asks for a portal, as the agent's starter sells and none is picked. */
const NoPortal = () => {
  const { t } = useTranslation('frontline');
  const portals = usePortals();

  return (
    <Alert variant="warning">
      <IconAlertTriangle />
      <Alert.Title>
        {t('agent-portal-missing', 'Connect a store, hotel or tour portal')}
      </Alert.Title>
      <Alert.Description>
        {portals.length > 0
          ? t(
              'agent-portal-pick',
              'The agent reads live prices and availability from it. Pick it above. Without one, it hands those questions to a person.',
            )
          : t(
              'agent-portal-none',
              'The agent reads live prices and availability from it. Add one in Settings › Portals, then pick it here.',
            )}
      </Alert.Description>
    </Alert>
  );
};

/** What the connected portal gives the agent, or a warning that it has none or a broken one. */
const Connection = () => {
  const { t } = useTranslation('frontline');
  const { control } = useFormContext<AgentFields>();
  const portalId = useWatch({ control, name: 'portalId' });
  const { starter, blind } = useJob();
  const portal = usePortalHealth(portalId);

  if (blind) return <NoPortal />;

  if (!portal) return null;

  const { name, missing } = portal;

  if (portal.state === 'unknown')
    return (
      <p className="text-sm wrap-anywhere text-muted-foreground">
        {t('agent-portal-unknown', '{{name}} is picked. Its connection could not be checked.', {
          name,
        })}
      </p>
    );

  if (portal.state === 'gone')
    return (
      <Disconnected
        title={t('agent-portal-gone', 'This business app was deleted')}
        fix={t('agent-portal-gone-fix', 'Pick another one above.')}
      />
    );

  if (portal.state === 'empty')
    return (
      <Disconnected
        title={t('agent-portal-empty', 'No app connected')}
        fix={t('agent-portal-empty-fix', 'Connect a store, hotel or tour app to {{name}}.', {
          name,
        })}
      />
    );

  if (portal.state === 'off')
    return (
      <Disconnected
        title={t('agent-portal-off', 'App not installed')}
        fix={t(
          'agent-portal-off-fix',
          '{{name}} needs {{missing}}: install it in Settings › Plugins.',
          { name, missing },
        )}
      />
    );

  const can = starter?.can.length
    ? starter.can
    : [t('agent-can-own', "Signed-in customers' own orders and bookings")];

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <IconPlugConnected aria-hidden className="size-4 text-success-text" />
      <span className="font-medium">
        {t('agent-portal-connected', 'Connected to {{name}}:', { name })}
      </span>
      {can.map((one) => (
        <Badge key={one} variant="secondary">
          {one}
        </Badge>
      ))}
    </div>
  );
};

/**
 * What the agent does and the business app it reads from, first on its page, as the rest of its
 * set-up follows from them. A new agent starts here from a starter.
 */
export const JobCard = ({ starters = false }: { starters?: boolean }) => {
  const { t } = useTranslation('frontline');

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-background p-5">
      <div>
        <h2 className="text-base font-semibold">{t('agent-job', 'Job and connected app')}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            'agent-job-hint',
            'What it does, and the store, hotel or tour portal it reads live prices and availability from.',
          )}
        </p>
      </div>
      {starters && <Starters />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <PortalField />
      </div>
      <Connection />
    </section>
  );
};

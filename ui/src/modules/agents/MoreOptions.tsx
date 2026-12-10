import { orpc as core } from '@erxes/core-contract/client';
import { useQuery } from '@tanstack/react-query';
import { Collapsible, Form, Select, Switch } from 'erxes-ui';
import { useFormContext, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { InfoTip } from './InfoTip.tsx';
import type { AgentFields } from './queries.ts';

/** The Select's value for none, or the organisation's own. */
const NONE = 'none';

/** The organisation's own AI model, or one of a provider it connected. */
const ModelField = () => {
  const { t } = useTranslation('frontline');
  const { setValue, control } = useFormContext<AgentFields>();
  const [provider, model] = useWatch({ control, name: ['provider', 'model'] });
  const catalog = useQuery(core.assistant.models.queryOptions());
  const label = t('agent-model', 'Model');

  const options = (catalog.data?.data ?? []).flatMap((offered) =>
    offered.models.map(({ id, name }) => ({
      value: `${offered.provider}/${id}`,
      provider: offered.provider,
      model: id,
      label: `${offered.label} · ${name ?? id}`,
    })),
  );

  const value = provider && model ? `${provider}/${model}` : NONE;
  const picked = options.find((option) => option.value === value);

  return (
    <Form.Item>
      <span className="flex h-5 items-center">
        <Form.Label>{label}</Form.Label>
      </span>
      <Select
        value={value}
        onValueChange={(next) => {
          const option = options.find((one) => one.value === next);

          if (!option && next !== NONE) return;

          setValue('provider', option?.provider ?? null, { shouldDirty: true });
          setValue('model', option?.model ?? null, { shouldDirty: true });
        }}
      >
        <Select.Trigger aria-label={label}>
          <Select.Value>
            {picked?.label ?? model ?? t('agent-model-default', 'Default')}
          </Select.Value>
        </Select.Trigger>
        <Select.Content>
          <Select.Item value={NONE}>{t('agent-model-default', 'Default')}</Select.Item>
          {value !== NONE && !picked && <Select.Item value={value}>{model}</Select.Item>}
          {options.map((option) => (
            <Select.Item key={option.value} value={option.value}>
              {option.label}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
    </Form.Item>
  );
};

/** The portal whose customers it sells to: a store, hotel or tour site. */
const PortalField = () => {
  const { t } = useTranslation('frontline');
  const { setValue, control } = useFormContext<AgentFields>();
  const portalId = useWatch({ control, name: 'portalId' });
  const portals = useQuery(core.portals.list.queryOptions()).data?.data ?? [];
  const label = t('agent-portal', 'Portal');

  const picked = portals.find((portal) => portal.id === portalId);

  return (
    <Form.Item>
      <span className="flex h-5 items-center gap-1">
        <Form.Label>{label}</Form.Label>
        <InfoTip
          label={t('agent-portal-tip', 'Shows signed-in customers their own orders and bookings')}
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

/** Whether it may look things up on the web. */
const WebField = () => {
  const { t } = useTranslation('frontline');
  const { control } = useFormContext<AgentFields>();

  return (
    <Form.Field
      control={control}
      name="web"
      render={({ field }) => (
        <Form.Item className="sm:col-span-2">
          <div className="flex items-center gap-3">
            <Form.Control>
              <Switch checked={field.value} onCheckedChange={field.onChange} />
            </Form.Control>
            <Form.Label>{t('agent-web', 'Search the web')}</Form.Label>
          </div>
        </Form.Item>
      )}
    />
  );
};

/** The model, portal and web search, folded until asked for; most agents need none. */
export const MoreOptions = () => {
  const { t } = useTranslation('frontline');

  return (
    <section className="rounded-lg border bg-background p-5">
      <Collapsible>
        <Collapsible.Trigger className="w-full">
          <span className="flex items-center gap-2 text-sm font-medium">
            <Collapsible.TriggerIcon />
            {t('more-options', 'More options')}
          </span>
        </Collapsible.Trigger>
        <Collapsible.Panel>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <ModelField />
            <PortalField />
            <WebField />
          </div>
        </Collapsible.Panel>
      </Collapsible>
    </section>
  );
};

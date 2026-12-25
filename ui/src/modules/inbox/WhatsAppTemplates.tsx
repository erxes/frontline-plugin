import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, Input, Select, Spinner } from 'erxes-ui';
import { useState } from 'react';
import type { InferClientOutputs } from '@orpc/client';
import type { Client } from '@frontline/api';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { useMessageChange } from './changes.ts';

type Template =
  InferClientOutputs<Client>['integrations']['whatsapp']['templates']['templates'][number];

const keyOf = ({ name, language }: Template) => `${name} · ${language}`;

/** A picked template's variables, its preview and Send. */
const TemplateForm = ({
  conversationId,
  template,
  onSent,
}: {
  conversationId: string;
  template: Template;
  onSent: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const [values, setValues] = useState<Record<string, string>>({});
  const change = useMessageChange();

  const send = useMutation(
    orpc.integrations.whatsapp.sendTemplate.mutationOptions({
      ...change,
      onSuccess: () => {
        change.onSuccess();
        onSent();
      },
    }),
  );

  const preview = template.body.replace(
    /\{\{\s*([a-z0-9_]+)\s*\}\}/g,
    (match, key: string) => values[key] || match,
  );

  const submit = () =>
    send.mutate({ conversationId, name: template.name, language: template.language, values });

  return (
    <>
      {template.variables.map((key) => {
        const label = t('wa-variable', 'Value for {{variable}}', { variable: key });

        return (
          <Input
            key={key}
            value={values[key] ?? ''}
            maxLength={1024}
            placeholder={label}
            aria-label={label}
            onChange={(event) => setValues({ ...values, [key]: event.target.value })}
          />
        );
      })}
      <output className="rounded-md bg-muted p-2 text-sm whitespace-pre-wrap">
        {[template.header, preview, template.footer].filter(Boolean).join('\n\n')}
      </output>
      {send.error && (
        <p role="alert" className="text-xs text-destructive-text">
          {send.error.message}
        </p>
      )}
      <Button
        type="button"
        size="sm"
        className="self-end"
        disabled={send.isPending || template.variables.some((key) => !values[key]?.trim())}
        onClick={submit}
      >
        {t('wa-send-template', 'Send template')}
      </Button>
    </>
  );
};

/** An approved template picked, its variables filled in, previewed and sent. */
export const WhatsAppTemplates = ({
  conversationId,
  onSent,
}: {
  conversationId: string;
  onSent: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const [picked, setPicked] = useState('');

  const list = useQuery(
    orpc.integrations.whatsapp.templates.queryOptions({ input: { conversationId } }),
  );

  if (list.isPending) return <Spinner />;

  if (list.error)
    return (
      <p role="alert" className="text-xs text-destructive-text">
        {list.error.message}
      </p>
    );

  const { templates } = list.data;

  if (!templates.length)
    return (
      <p className="text-xs text-muted-foreground">
        {t('wa-no-templates', 'No approved templates yet. Create one in WhatsApp Manager.')}
      </p>
    );

  const template = templates.find((item) => keyOf(item) === picked);

  return (
    <div className="flex flex-col gap-2">
      <Select value={picked} onValueChange={(next) => setPicked(next ?? '')}>
        <Select.Trigger aria-label={t('wa-template', 'Template')}>
          <Select.Value>{() => picked || t('wa-pick-template', 'Pick a template')}</Select.Value>
        </Select.Trigger>
        <Select.Content>
          {templates.map((item) => (
            <Select.Item key={keyOf(item)} value={keyOf(item)}>
              {keyOf(item)}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
      {template && (
        <TemplateForm
          key={picked}
          conversationId={conversationId}
          template={template}
          onSent={onSent}
        />
      )}
    </div>
  );
};

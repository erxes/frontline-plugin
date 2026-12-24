import { accepted } from '@frontline/api/whatsapp/media';
import { IconList, IconMapPin, IconTemplate } from '@tabler/icons-react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Button, Input, StringArrayInput } from 'erxes-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMinute } from '~/shared/hooks.ts';
import { messagesOptions, threadOf } from './queries.ts';
import type { Sending } from './changes.ts';
import { WhatsAppTemplates } from './WhatsAppTemplates.tsx';

type Options = Pick<Sending, 'latitude' | 'longitude' | 'replyButtons'>;

type Mode = 'text' | 'location' | 'buttons';

const empty: Options = {};

export const useWhatsAppReply = (
  enabled: boolean,
  attachments: Sending['attachments'],
  text: string,
) => {
  const { t } = useTranslation('frontline');
  const [mode, setMode] = useState<Mode>('text');
  const [options, setOptions] = useState(empty);

  const change = (next: Mode) => {
    setMode(next);
    setOptions(empty);
  };

  const error = () => {
    if (!enabled) return;

    if (attachments?.some((file) => file.type && !accepted(file.type, file.size)))
      return t(
        'wa-file',
        'Use JPEG or PNG up to 5 MB, audio or video up to 16 MB, or a supported document up to 25 MB.',
      );

    if (
      mode === 'location' &&
      (options.latitude === undefined ||
        options.longitude === undefined ||
        Math.abs(options.latitude) > 90 ||
        Math.abs(options.longitude) > 180 ||
        !text ||
        text.length > 256)
    )
      return t(
        'wa-coordinates',
        'Enter valid coordinates and use the message as the place name (up to 256 characters).',
      );
    const buttons = options.replyButtons;

    if (
      mode === 'buttons' &&
      (!buttons?.length ||
        buttons.length > 3 ||
        new Set(buttons).size !== buttons.length ||
        buttons.some((title) => title.length > 20) ||
        !text ||
        text.length > 1024)
    )
      return t(
        'wa-buttons-hint',
        'Write a message up to 1,024 characters. Add one to three distinct buttons, up to 20 characters each.',
      );

    return undefined;
  };

  return { mode, change, options: enabled ? options : empty, setOptions, error: error(), enabled };
};

const ReplyWindow = ({ conversationId }: { conversationId: string }) => {
  const { t } = useTranslation('frontline');

  // Watch the thread's cached pages without a second request or a clock based on team replies.
  const { data, hasPreviousPage } = useInfiniteQuery({
    ...messagesOptions(conversationId),
    enabled: false,
  });

  const last = hasPreviousPage
    ? undefined
    : threadOf(data).findLast((m) => m.customerId && !m.internal);

  const closesAt = last ? last.createdAt.getTime() + 86_400_000 : null;
  const now = useMinute(closesAt);

  if (!closesAt || now < closesAt) return null;

  return (
    <output className="text-xs text-muted-foreground">
      {t(
        'wa-window',
        'The 24-hour WhatsApp reply window has closed. Send an approved template or wait for the customer to write again. Internal notes still work.',
      )}
    </output>
  );
};

const ReplyKinds = ({
  mode,
  change,
  templates,
  onTemplates,
}: {
  mode: Mode;
  change: (next: Mode) => void;
  templates: boolean;
  onTemplates: () => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <div className="flex flex-wrap gap-1">
      <Button
        type="button"
        size="xs"
        variant="ghost"
        aria-pressed={mode === 'location'}
        onClick={() => change(mode === 'location' ? 'text' : 'location')}
      >
        <IconMapPin />
        {t('wa-location', 'Location')}
      </Button>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        aria-pressed={mode === 'buttons'}
        onClick={() => change(mode === 'buttons' ? 'text' : 'buttons')}
      >
        <IconList />
        {t('wa-buttons', 'Reply buttons')}
      </Button>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        aria-pressed={templates}
        onClick={onTemplates}
      >
        <IconTemplate />
        {t('wa-template', 'Template')}
      </Button>
    </div>
  );
};

export const WhatsAppComposer = ({
  reply,
  conversationId,
}: {
  reply: ReturnType<typeof useWhatsAppReply>;
  conversationId: string;
}) => {
  const { t } = useTranslation('frontline');
  const id = useId();
  const { mode, change, options, setOptions, error } = reply;
  const [templates, setTemplates] = useState(false);

  return (
    <div className="flex flex-col gap-1 px-3 py-1">
      <ReplyWindow conversationId={conversationId} />
      <ReplyKinds
        mode={mode}
        change={change}
        templates={templates}
        onTemplates={() => setTemplates(!templates)}
      />
      {templates && (
        <WhatsAppTemplates conversationId={conversationId} onSent={() => setTemplates(false)} />
      )}
      {mode === 'location' && (
        <div className="flex gap-2">
          {(['latitude', 'longitude'] as const).map((field) => {
            const label = field === 'latitude' ? t('wa-lat', 'Latitude') : t('wa-lon', 'Longitude');

            return (
              <Input
                key={field}
                type="number"
                step="any"
                value={options[field] ?? ''}
                required
                placeholder={label}
                aria-label={label}
                onChange={(event) =>
                  setOptions({
                    ...options,
                    [field]: event.target.value ? event.target.valueAsNumber : undefined,
                  })
                }
              />
            );
          })}
        </div>
      )}
      {mode === 'buttons' && (
        <>
          <label className="sr-only" htmlFor={id}>
            {t('wa-buttons', 'Reply buttons')}
          </label>
          <StringArrayInput
            id={id}
            value={options.replyButtons ?? []}
            onValueChange={(replyButtons) => setOptions({ replyButtons })}
            placeholder={t('wa-option', 'Type a label and press Enter')}
          />
        </>
      )}
      {error && <output className="text-xs text-muted-foreground">{error}</output>}
    </div>
  );
};

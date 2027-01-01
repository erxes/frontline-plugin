import { orpc as core } from '@erxes/core-contract/client';
import { IconLoader2, IconMailOpened } from '@tabler/icons-react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Button, Can, EntityPicker, IconTip, Popover, toast } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDebounce } from 'use-debounce';
import { SEARCH_PAUSE_MS } from '~/shared/Pickers.tsx';
import { emailTemplateHtml, hasPictures } from './emailTemplateHtml.ts';

/** The permissions core reads email templates with; either will do. */
const READS_TEMPLATES = ['broadcasts.view', 'automations.manage'];

type PickerProps = { onPick: (html: string) => void };

/** Core's templates, newest first, searched on core as the member types. */
const TemplateList = ({ onPick }: { onPick: (id: string) => void }) => {
  const { t } = useTranslation('frontline');
  const [search, setSearch] = useState('');
  const [asked] = useDebounce(search.trim(), SEARCH_PAUSE_MS);

  const templates = useQuery({
    ...core.emailTemplates.list.queryOptions({ input: { search: asked || undefined, limit: 50 } }),
    placeholderData: keepPreviousData,
  });

  return (
    <EntityPicker
      items={templates.data?.data ?? []}
      itemKey={(template) => ({ id: template.id, label: template.name })}
      value={[]}
      onValueChange={([id]) => id && onPick(id)}
      loading={templates.isPending}
      error={templates.error}
      onSearchChange={setSearch}
      searchPlaceholder={t('search-email-templates', 'Search email templates')}
    />
  );
};

const Picker = ({ onPick }: PickerProps) => {
  const { t } = useTranslation('frontline');
  const [open, setOpen] = useState(false);
  const label = t('email-templates', 'Email templates');

  const read = useMutation({
    mutationFn: (id: string) => core.emailTemplates.get.call({ id }),
    onError: (error) =>
      toast({
        variant: 'destructive',
        title: t('email-template-failed', 'Could not open the template'),
        description: error.message,
      }),
  });

  const pick = (id: string) => {
    setOpen(false);
    // Runs only while the picker is on screen, so a mail discarded meanwhile stays gone.
    read.mutate(id, {
      onSuccess: ({ content }) => {
        onPick(emailTemplateHtml(content));

        if (hasPictures(content))
          toast({
            title: t('email-template-pictures', "The template's pictures were left out"),
            description: t('email-template-pictures-hint', 'Attach them to the mail instead.'),
          });
      },
    });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <IconTip label={label}>
        <Popover.Trigger
          render={
            <Button
              type="button"
              variant="ghost"
              tone="muted"
              size="icon"
              aria-label={label}
              disabled={read.isPending}
            >
              {read.isPending ? (
                <IconLoader2 aria-hidden className="animate-spin motion-reduce:animate-none" />
              ) : (
                <IconMailOpened />
              )}
            </Button>
          }
        />
      </IconTip>
      <Popover.Content side="top" align="start" className="w-80" aria-label={label}>
        <TemplateList onPick={pick} />
      </Popover.Content>
    </Popover>
  );
};

/**
 * The organisation's email templates, kept in core, in a popover over a new mail; the one picked
 * goes into the message. Members whose role can't read them don't see it.
 */
export const EmailTemplatePicker = ({ onPick }: PickerProps) => (
  <Can actions={READS_TEMPLATES}>
    <Picker onPick={onPick} />
  </Can>
);

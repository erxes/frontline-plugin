import { IconPlus } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Button, useOpenRecord } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { FormName, StatusBadge } from '@/forms/FormCells.tsx';
import { FORMS_PATH } from '@/forms/useForms.ts';
import { orpc } from '~/orpc.ts';
import { FORM_TYPE } from '~/plugin.ts';
import { channelRule, listPath } from '~/shared/listPath.ts';
import { FullPageLink, TabActions } from './ChannelTabs.tsx';
import type { Channel } from './useChannels.ts';
import { RecordRows, TabBody } from '~/shared/RecordRows.tsx';

/**
 * The Forms section: the channel's forms, newest first, each opening its own page with how many
 * sent it. Its admins draft a new one here; Manage opens the forms list narrowed to the channel.
 */
export const ChannelForms = ({ channel }: { channel: Channel }) => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const rule = channelRule(channel.id);

  const forms = useQuery(
    orpc.forms.list.queryOptions({
      input: { filter: JSON.stringify({ match: 'all', rules: [rule] }) },
    }),
  );

  const rows = forms.data?.forms ?? [];

  return (
    <TabBody>
      <TabActions>
        {channel.canManage && (
          <Button variant="secondary" onClick={() => openNew(FORM_TYPE, { channelId: channel.id })}>
            <IconPlus />
            {t('create-form', 'Create form')}
          </Button>
        )}
        <FullPageLink
          to={listPath(FORMS_PATH, rule)}
          label={t('manage-channel-forms', 'Manage channel forms')}
        />
      </TabActions>
      <RecordRows
        loading={forms.isPending}
        error={forms.error}
        empty={rows.length === 0}
        none={t('no-forms-description', 'Build a form to gather leads and feedback on your site.')}
      >
        {rows.map((form) => (
          <li key={form.id} className="flex min-h-9 items-center gap-3 px-2 text-sm">
            <span className="flex min-w-0 flex-1">
              <FormName form={form} />
            </span>
            <StatusBadge status={form.status} />
            <span className="shrink-0 text-right text-muted-foreground">
              {t('form-submission-count', {
                defaultValue: '{{count}} sent',
                count: form.submissionCount,
              })}
            </span>
          </li>
        ))}
      </RecordRows>
    </TabBody>
  );
};

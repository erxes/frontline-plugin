import { IconCircleDot, IconMail } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Badge, PanelField, PanelSection, Skeleton } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { channelSettingsPath } from '~/shared/channelScope.ts';
import { PickerField } from '~/shared/Pickers.tsx';
import { integrationsQuery } from '~/shared/reference.ts';
import { type Pipeline, useEditPipeline, useStatuses } from './queries.ts';

/**
 * The channel's mailbox whose new mail opens tickets in the pipeline, and the status they start
 * in. A reply to a ticket's mail lands on that ticket, and an answer in its Comments goes out as
 * mail from the mailbox.
 */
export const PipelineMailbox = ({ pipeline }: { pipeline: Pipeline }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditPipeline(pipeline.id);
  const integrations = useQuery(integrationsQuery);
  const statuses = useStatuses(pipeline.id);
  const { channelId, mailIntegrationId, mailStatusId } = pipeline;

  const mailboxes = (integrations.data ?? []).filter(
    (row) => row.kind === 'mail' && row.channelId === channelId,
  );

  const mailbox = mailboxes.find((row) => row.id === mailIntegrationId);
  const status = statuses.data?.find((row) => row.id === mailStatusId);
  const stopped = mailbox && !(mailbox.isActive && mailbox.isConnected);
  const none = t('none', 'None');
  const first = t('pipeline-mail-first-status', 'First status');

  return (
    <PanelSection title={t('pipeline-mail', 'Tickets from email')}>
      {integrations.isPending && <Skeleton className="mx-2 h-4" />}
      {integrations.error && (
        <p role="alert" className="px-2 text-xs text-destructive-text">
          {integrations.error.message}
        </p>
      )}
      {integrations.data && mailboxes.length === 0 && (
        <p className="px-2 text-xs text-muted-foreground">
          {t('pipeline-mail-none', 'This channel has no mailbox yet.')}{' '}
          <Link className="underline" to={channelSettingsPath(channelId, 'integrations/mail')}>
            {t('pipeline-mail-connect', 'Connect one')}
          </Link>
        </p>
      )}
      {mailboxes.length > 0 && (
        <fieldset
          disabled={!pipeline.canManage}
          className="contents [&_button:disabled]:cursor-default [&_button:disabled]:opacity-100"
        >
          <PanelField icon={IconMail} label={t('pipeline-mailbox', 'Mailbox')}>
            <PickerField
              label={t('pipeline-mailbox', 'Mailbox')}
              placeholder={none}
              noneLabel={none}
              display={<span className="truncate">{mailbox?.name}</span>}
              options={mailboxes.map(({ id, name }) => ({ value: id, label: name }))}
              value={mailbox ? [mailbox.id] : []}
              onValueChange={([id]) => edit({ mailIntegrationId: id ?? null })}
            />
          </PanelField>
          {mailbox && (
            <PanelField icon={IconCircleDot} label={t('pipeline-mail-status', 'New tickets are')}>
              <PickerField
                label={t('pipeline-mail-status', 'New tickets are')}
                placeholder={first}
                noneLabel={first}
                display={<span className="truncate">{status?.name}</span>}
                options={(statuses.data ?? []).map(({ id, name }) => ({ value: id, label: name }))}
                value={status ? [status.id] : []}
                onValueChange={([id]) => edit({ mailStatusId: id ?? null })}
              />
            </PanelField>
          )}
        </fieldset>
      )}
      {stopped && (
        <p role="alert" className="px-2">
          <Badge variant="destructive">
            {t('pipeline-mail-stopped', 'This mailbox is off, so its mail opens no tickets')}
          </Badge>
        </p>
      )}
    </PanelSection>
  );
};

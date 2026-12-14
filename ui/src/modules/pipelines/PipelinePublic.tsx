import { IconCircleCheck, IconLink, IconWorld } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { CopyText, PanelField, PanelSection, Skeleton, Switch, useConfirm } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { iconOf } from '@/tickets/fieldKinds.ts';
import { orpc } from '~/orpc.ts';
import { type Pipeline, useEditPipeline } from './queries.ts';

/** A private pipeline's tickets show to nobody outside. */
const showsPublicly = (pipeline: Pipeline) =>
  pipeline.publicTickets && pipeline.visibility !== 'private';

/** Where a website or app reads the pipeline's public tickets, copied with a click. */
const PublicAddress = ({ id }: { id: string }) => {
  const address = useQuery(orpc.pipelines.publicAddress.queryOptions({ input: { id } }));

  if (address.error)
    return (
      <p role="alert" className="px-2 text-xs text-destructive-text">
        {address.error.message}
      </p>
    );

  if (!address.data) return <Skeleton className="mx-2 h-4" />;

  return (
    <div className="min-w-0 px-2">
      <CopyText value={address.data.url} className="max-w-full">
        <span className="truncate font-mono text-xs">{address.data.url}</span>
      </CopyText>
    </div>
  );
};

/**
 * Whether anyone, signed out, reads the pipeline's tickets, asked before it is turned on, and
 * whether a customer's waits for the team to show it. A private pipeline shows its tickets to
 * nobody outside.
 */
export const PublicTickets = ({ pipeline }: { pipeline: Pipeline }) => {
  const { t } = useTranslation('frontline');
  const { confirm } = useConfirm();
  const edit = useEditPipeline(pipeline.id);
  const isPrivate = pipeline.visibility === 'private';
  const shown = showsPublicly(pipeline);

  const show = () =>
    void confirm({
      message: t('pipeline-public-confirm', "Show this pipeline's tickets to everyone?"),
      options: {
        okLabel: t('pipeline-public-ok', 'Show publicly'),
        description: t(
          'pipeline-public-description',
          'Anyone can see the number, name, description, photos, files, status and dates of every ticket in it, and the fields you pick, including tickets already filed.',
        ),
      },
    }).then(() => edit({ publicTickets: true }));

  return (
    <>
      <PanelField icon={IconWorld} label={t('ticket-public', 'Show publicly')}>
        <Switch
          aria-label={t('pipeline-public-of', 'Show tickets of {{name}} publicly', {
            name: pipeline.name,
          })}
          checked={shown}
          disabled={!pipeline.canManage || isPrivate}
          onCheckedChange={(on) => (on ? show() : edit({ publicTickets: false }))}
          className="mx-2"
        />
      </PanelField>
      {shown && (
        <>
          <PanelField
            icon={IconCircleCheck}
            label={t('pipeline-approve-public', 'Approve tickets first')}
          >
            <Switch
              aria-label={t(
                'pipeline-approve-public-of',
                "Approve customers' tickets of {{name}}",
                {
                  name: pipeline.name,
                },
              )}
              checked={pipeline.approvePublic}
              disabled={!pipeline.canManage}
              onCheckedChange={(approvePublic) => edit({ approvePublic })}
              className="mx-2"
            />
          </PanelField>
          <PanelField icon={IconLink} label={t('public-address', 'Public address')} cell={false}>
            <PublicAddress id={pipeline.id} />
          </PanelField>
        </>
      )}
    </>
  );
};

/** Which of the ticket fields its public tickets show, each off until the admin turns it on. */
export const PublicFields = ({ pipeline }: { pipeline: Pipeline }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditPipeline(pipeline.id);
  const { id, publicFieldIds } = pipeline;

  const fields = useQuery(
    orpc.pipelines.publicFields.queryOptions({ input: { id }, enabled: showsPublicly(pipeline) }),
  );

  if (!showsPublicly(pipeline) || fields.data?.length === 0) return null;

  return (
    <PanelSection title={t('pipeline-public-fields', 'Fields shown publicly')}>
      {fields.error && (
        <p role="alert" className="px-2 text-xs text-destructive-text">
          {fields.error.message}
        </p>
      )}
      {fields.data?.map((field) => (
        <PanelField key={field.id} icon={iconOf(field)} label={field.label}>
          <Switch
            aria-label={t('pipeline-public-field', 'Show {{name}} publicly', { name: field.label })}
            checked={publicFieldIds.includes(field.id)}
            disabled={!pipeline.canManage}
            onCheckedChange={(on) =>
              edit({
                publicFieldIds: on
                  ? [...publicFieldIds, field.id]
                  : publicFieldIds.filter((picked) => picked !== field.id),
              })
            }
            className="mx-2"
          />
        </PanelField>
      ))}
    </PanelSection>
  );
};

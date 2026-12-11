import { IconDeviceMobile, IconMessageCircle } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { PanelField, PanelSection, Skeleton, Switch } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { type Pipeline, useEditPipeline, usePipelineChange } from './queries.ts';

/**
 * The portals whose signed-in customers file tickets in the pipeline, from the organisation's
 * websites and apps, each off until the admin turns it on.
 */
export const PipelinePortals = ({ pipeline }: { pipeline: Pipeline }) => {
  const { t } = useTranslation('frontline');
  const { id, canManage } = pipeline;
  const portals = useQuery(orpc.pipelines.portals.queryOptions({ input: { id } }));
  const set = useMutation(orpc.pipelines.setPortal.mutationOptions(usePipelineChange()));

  return (
    <PanelSection title={t('pipeline-portals', 'Customers file tickets from')}>
      {portals.isPending && <Skeleton className="mx-2 h-4" />}
      {portals.error && (
        <p role="alert" className="px-2 text-xs text-destructive-text">
          {portals.error.message}
        </p>
      )}
      {portals.data?.length === 0 && (
        <p className="px-2 text-xs text-muted-foreground">
          {t('pipeline-portals-none', 'No portals yet. Add one in Settings › Portals.')}
        </p>
      )}
      {portals.data?.map((portal) => (
        <PanelField key={portal.id} icon={IconDeviceMobile} label={portal.name}>
          <Switch
            aria-label={t('pipeline-portal', 'Customers of {{name}} file tickets', {
              name: portal.name,
            })}
            checked={portal.takesTickets}
            disabled={!canManage || set.isPending}
            onCheckedChange={(takesTickets) =>
              set.mutate({ id, portalId: portal.id, takesTickets })
            }
            className="mx-2"
          />
        </PanelField>
      ))}
    </PanelSection>
  );
};

/** Whether the pipeline's customers comment on its tickets; nothing while it takes none of theirs. */
export const CustomerComments = ({ pipeline }: { pipeline: Pipeline }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditPipeline(pipeline.id);

  if (pipeline.portalIds.length === 0) return null;

  return (
    <PanelField
      icon={IconMessageCircle}
      label={t('pipeline-customer-comments', 'Customers can comment')}
    >
      <Switch
        aria-label={t('pipeline-customer-comments', 'Customers can comment')}
        checked={pipeline.customerComments}
        disabled={!pipeline.canManage}
        onCheckedChange={(customerComments) => edit({ customerComments })}
        className="mx-2"
      />
    </PanelField>
  );
};

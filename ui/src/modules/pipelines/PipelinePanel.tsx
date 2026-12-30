import {
  IconAlignLeft,
  IconArrowBarToRight,
  IconDots,
  IconTrash,
  IconLock,
  IconTicket,
} from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import {
  Button,
  PanelField,
  PanelSection,
  Skeleton,
  Spinner,
  TextField,
  type TRecordSlotProps,
  Badge,
} from 'erxes-ui';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { ActionsMenu } from '~/shared/Records.tsx';
import { MoveToChannel, useStartMove } from '~/shared/MoveToChannel.tsx';
import { TicketFields } from './PipelineTickets.tsx';
import {
  type Pipeline,
  useDeletePipelines,
  useEditPipeline,
  usePipeline,
  usePipelineChange,
} from './queries.ts';
import { PanelError, TitleField, PageLink, ReadOnly, RecordMeta } from '~/shared/Panel.tsx';
import { ChannelLink } from '~/shared/ChannelSelect.tsx';
import { channelTicketsPath } from '~/shared/listPath.ts';
import { PIPELINE_TYPE } from '~/plugin.ts';

/**
 * The pipeline's menu, behind `trigger`: move it to another channel the member is an admin of,
 * or delete it. Members who can't change it get no menu.
 */
export const PipelineMenu = ({
  pipeline,
  trigger,
}: {
  pipeline: Pipeline;
  trigger: ComponentProps<typeof ActionsMenu>['trigger'];
}) => {
  const { t } = useTranslation('frontline');
  const { deletePipelines } = useDeletePipelines();
  const startMove = useStartMove({ contentType: PIPELINE_TYPE, contentId: pipeline.id });

  if (!pipeline.canManage) return null;

  return (
    <ActionsMenu
      trigger={trigger}
      actions={[
        {
          value: 'move',
          icon: <IconArrowBarToRight />,
          label: t('move-to-channel', 'Move to channel'),
          onSelect: startMove,
        },
        {
          value: 'delete',
          icon: <IconTrash />,
          label: t('delete', 'Delete'),
          onSelect: () => void deletePipelines([pipeline.id]),
        },
      ]}
    />
  );
};

/** A slot's pipeline: a spinner while it loads, the refusal when the API gives one. */
export const WithPipeline = ({
  id,
  children,
}: {
  id: string;
  children: (pipeline: Pipeline) => ReactNode;
}) => {
  const pipeline = usePipeline(id);

  if (pipeline.isPending) return <Spinner area="lg" />;

  if (pipeline.isError) return <PanelError>{pipeline.error.message}</PanelError>;

  return children(pipeline.data);
};

/** The pipeline's name, renamed in place by its channel's admins. */
export const PipelineTitle = ({ contentId }: TRecordSlotProps) => {
  const pipeline = usePipeline(contentId);
  const edit = useEditPipeline(contentId);

  if (pipeline.isPending) return <Skeleton className="h-5 w-40" />;

  if (pipeline.isError) return pipeline.error.message;

  return (
    <TitleField
      scope={`frontline-pipeline.${contentId}.name`}
      value={pipeline.data.name}
      canEdit={pipeline.data.canManage}
      onSave={(name) => edit({ name })}
    />
  );
};

/** Under the name: its channel, and whether only its members see it. */
export const PipelineSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { data: pipeline } = usePipeline(contentId);

  if (!pipeline) return null;

  return (
    <>
      <ChannelLink id={pipeline.channelId} />
      {pipeline.visibility === 'private' && (
        <Badge variant="secondary">
          <IconLock />
          {t('private', 'Private')}
        </Badge>
      )}
    </>
  );
};

/** Asks which channel the pipeline moves to, once its menu's "Move to channel" is picked. */
export const PipelineSummary = ({ contentId }: TRecordSlotProps) => {
  const { data: pipeline } = usePipeline(contentId);
  const move = useMutation(orpc.pipelines.update.mutationOptions(usePipelineChange()));

  if (!pipeline?.canManage) return null;

  return (
    <MoveToChannel
      id={pipeline.id}
      channelId={pipeline.channelId}
      onMove={(channelId) => move.mutateAsync({ id: pipeline.id, channelId })}
    />
  );
};

/** The header's menu, for its channel's admins. */
export const PipelineActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { data } = usePipeline(contentId);

  if (!data) return null;

  return (
    <PipelineMenu
      pipeline={data}
      trigger={
        <Button variant="ghost" size="icon" aria-label={t('pipeline-menu', 'Pipeline actions')}>
          <IconDots />
        </Button>
      }
    />
  );
};

/** What the pipeline is for, edited in place, and the page its tickets are on. */
const PipelineFields = ({ pipeline }: { pipeline: Pipeline }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditPipeline(pipeline.id);

  return (
    <PanelSection title={t('general', 'General')}>
      <ReadOnly when={!pipeline.canManage}>
        <PanelField icon={IconAlignLeft} label={t('description', 'Description')}>
          <TextField
            scope={`frontline-pipeline.${pipeline.id}.description`}
            value={pipeline.description ?? ''}
            placeholder={t('add-description', 'Add a description')}
            onSave={(description) => edit({ description })}
          />
        </PanelField>
      </ReadOnly>
      <PanelField icon={IconTicket} label={t('tickets', 'Tickets')} cell={false}>
        <PageLink
          to={channelTicketsPath(pipeline.channelId, pipeline.id)}
          label={t('open-tickets', 'Open tickets')}
        />
      </PanelField>
    </PanelSection>
  );
};

/** The Detail tab: the pipeline's fields, then how its tickets are numbered and named. */
export const PipelineDetail = ({ contentId }: TRecordSlotProps) => (
  <WithPipeline id={contentId}>
    {(pipeline) => (
      <>
        <PipelineFields pipeline={pipeline} />
        <TicketFields pipeline={pipeline} />
        <RecordMeta
          createdBy={pipeline.createdBy}
          createdAt={pipeline.createdAt}
          updatedAt={pipeline.updatedAt}
        />
      </>
    )}
  </WithPipeline>
);

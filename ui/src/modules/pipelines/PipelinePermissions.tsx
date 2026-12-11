import {
  IconBuildingStore,
  IconCalendar,
  IconEye,
  IconLock,
  IconPencil,
  IconArrowsMove,
  IconSitemap,
  IconUser,
  IconUserShield,
} from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { PanelField, PanelSection, Spinner, Switch, type TRecordSlotProps } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { ReadOnly } from '~/shared/Panel.tsx';
import { MembersField } from '~/shared/MemberPicker.tsx';
import { CustomerComments, PipelinePortals } from './PipelinePortals.tsx';
import { PublicFields, PublicTickets } from './PipelinePublic.tsx';
import { WithPipeline } from './PipelinePanel.tsx';
import {
  type Pipeline,
  type Status,
  useEditPipeline,
  usePipelineChange,
  useStatuses,
} from './queries.ts';

type Check = 'isCheckUser' | 'isCheckDepartment' | 'isCheckBranch' | 'isCheckDate';

/**
 * Whether the pipeline, its statuses and its tickets show to every member of its channel, or only
 * to the ones it lists, whether its tickets show to anyone, and whether customers comment on them.
 */
const PipelineAccess = ({ pipeline }: { pipeline: Pipeline }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditPipeline(pipeline.id);
  const isPrivate = pipeline.visibility === 'private';

  return (
    <PanelSection title={t('pipeline', 'Pipeline')}>
      <PanelField icon={IconLock} label={t('pipeline-private', 'Private to its members')}>
        <Switch
          aria-label={t('pipeline-private-of', '{{name}} is private', { name: pipeline.name })}
          checked={isPrivate}
          disabled={!pipeline.canManage}
          onCheckedChange={(on) => edit({ visibility: on ? 'private' : 'public' })}
          className="mx-2"
        />
      </PanelField>
      {isPrivate && (
        <PanelField icon={IconEye} label={t('status-members', 'Who sees it')} cell={false}>
          <MembersField
            label={t('status-members-of', 'Who sees {{name}}', { name: pipeline.name })}
            value={pipeline.memberIds}
            onValueChange={(memberIds) => edit({ memberIds })}
          />
        </PanelField>
      )}
      <PublicTickets pipeline={pipeline} />
      <CustomerComments pipeline={pipeline} />
    </PanelSection>
  );
};

/** Who sees the pipeline's tickets beyond its channel: their own, their team's. */
const VisibilityFields = ({ pipeline }: { pipeline: Pipeline }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditPipeline(pipeline.id);

  const checks: { field: Check; icon: typeof IconUser; label: string; hint: string }[] = [
    {
      field: 'isCheckUser',
      icon: IconUser,
      label: t('check-user-short', 'Own tickets only'),
      hint: t('check-user', 'Members see only tickets they created, hold or follow'),
    },
    {
      field: 'isCheckDepartment',
      icon: IconSitemap,
      label: t('check-department-short', 'Department only'),
      hint: t('check-department', "Members see only their departments' tickets"),
    },
    {
      field: 'isCheckBranch',
      icon: IconBuildingStore,
      label: t('check-branch-short', 'Branch only'),
      hint: t('check-branch', "Members see only their branches' tickets"),
    },
    {
      field: 'isCheckDate',
      icon: IconCalendar,
      label: t('check-date-short', "Today's only"),
      hint: t('check-date', 'Members see only tickets created today'),
    },
  ];

  return (
    <PanelSection title={t('ticket-visibility', 'Ticket visibility')}>
      {checks.map((check) => (
        <PanelField key={check.field} icon={check.icon} label={check.label}>
          <Switch
            aria-label={check.hint}
            title={check.hint}
            checked={pipeline[check.field]}
            disabled={!pipeline.canManage}
            onCheckedChange={(on) => edit({ [check.field]: on })}
            className="mx-2"
          />
        </PanelField>
      ))}
      <PanelField
        icon={IconUserShield}
        label={t('sees-every-ticket', 'Sees every ticket')}
        cell={false}
      >
        <MembersField
          label={t('sees-every-ticket', 'Sees every ticket')}
          value={pipeline.excludeCheckUserIds}
          onValueChange={(excludeCheckUserIds) => edit({ excludeCheckUserIds })}
        />
      </PanelField>
    </PanelSection>
  );
};

/** One status's privacy, and who may edit and move its tickets; an empty list leaves it open. */
const StatusRights = ({ status, disabled }: { status: Status; disabled: boolean }) => {
  const { t } = useTranslation('frontline');
  const update = useMutation(orpc.pipelines.statuses.update.mutationOptions(usePipelineChange()));

  const save = (fields: Omit<Parameters<typeof update.mutate>[0], 'id'>) =>
    update.mutate({ id: status.id, ...fields });

  const isPrivate = status.visibilityType === 'private';

  return (
    <PanelSection title={status.name}>
      <PanelField icon={IconLock} label={t('status-private', 'Private to its members')}>
        <Switch
          aria-label={t('status-private-of', '{{name}} is private', { name: status.name })}
          checked={isPrivate}
          disabled={disabled}
          onCheckedChange={(on) => save({ visibilityType: on ? 'private' : 'public' })}
          className="mx-2"
        />
      </PanelField>
      {isPrivate && (
        <PanelField icon={IconEye} label={t('status-members', 'Who sees it')} cell={false}>
          <MembersField
            label={t('status-members-of', 'Who sees {{name}}', { name: status.name })}
            value={status.memberIds}
            onValueChange={(memberIds) => save({ memberIds })}
          />
        </PanelField>
      )}
      <PanelField
        icon={IconPencil}
        label={t('status-editors', 'Who edits its tickets')}
        cell={false}
      >
        <MembersField
          label={t('status-editors-of', 'Who edits tickets in {{name}}', { name: status.name })}
          value={status.canEditMemberIds}
          onValueChange={(canEditMemberIds) => save({ canEditMemberIds })}
        />
      </PanelField>
      <PanelField
        icon={IconArrowsMove}
        label={t('status-movers', 'Who moves its tickets')}
        cell={false}
      >
        <MembersField
          label={t('status-movers-of', 'Who moves tickets in {{name}}', { name: status.name })}
          value={status.canMoveMemberIds}
          onValueChange={(canMoveMemberIds) => save({ canMoveMemberIds })}
        />
      </PanelField>
    </PanelSection>
  );
};

const StatusesRights = ({ pipelineId, disabled }: { pipelineId: string; disabled: boolean }) => {
  const statuses = useStatuses(pipelineId);

  if (statuses.isPending) return <Spinner area="lg" />;

  return (statuses.data ?? []).map((status) => (
    <StatusRights key={status.id} status={status} disabled={disabled} />
  ));
};

/**
 * The pipeline's Permissions tab: who sees it, which customers file tickets in it, which tickets
 * its channel's members see, and per status who sees it, edits its tickets and moves them. Nobody
 * listed means every member of the channel. Only the channel's admins change it.
 */
export const PipelinePermissions = ({ contentId }: TRecordSlotProps) => (
  <WithPipeline id={contentId}>
    {(pipeline) => (
      <ReadOnly when={!pipeline.canManage}>
        <PipelineAccess pipeline={pipeline} />
        <PublicFields pipeline={pipeline} />
        <PipelinePortals pipeline={pipeline} />
        <VisibilityFields pipeline={pipeline} />
        <StatusesRights pipelineId={pipeline.id} disabled={!pipeline.canManage} />
      </ReadOnly>
    )}
  </WithPipeline>
);

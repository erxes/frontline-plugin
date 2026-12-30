import {
  IconExternalLink,
  IconGitBranch,
  IconMessageReply,
  IconPlus,
  IconTicket,
  IconTrash,
} from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Button,
  buttonVariants,
  Select,
  Spinner,
  type TRecordSlotProps,
  useOpenRecord,
} from 'erxes-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useChoices } from '@/tickets/queries.ts';
import { orpc } from '~/orpc.ts';
import { PIPELINE_TYPE, RESPONSE_TEMPLATE_TYPE } from '~/plugin.ts';
import { channelTicketsPath } from '~/shared/listPath.ts';
import { MemberChip } from '~/shared/Person.tsx';
import { TemplatesTable } from '@/responseTemplates/ResponseTemplatesPage.tsx';
import { templatesQuery } from '~/shared/reference.ts';
import { ChannelIntegrations } from './ChannelIntegrations.tsx';
import { channelSettingsPath } from '~/shared/channelScope.ts';
import { AddMembers, useRemoveMembers } from './ChannelMembersPage.tsx';
import {
  type Channel,
  type ChannelMember,
  useChannel,
  useChannelChange,
  useRoleNames,
} from './useChannels.ts';
import { PanelError } from '~/shared/Panel.tsx';
import { RecordRow, RecordRows, TabBody } from '~/shared/RecordRows.tsx';

/** A tab's body once the channel loads: its error, or `children` given the channel. */
const WithChannel = ({
  id,
  children,
}: {
  id: string;
  children: (channel: Channel) => ReactNode;
}) => {
  const channel = useChannel(id);

  if (channel.isPending) return <Spinner area="lg" />;

  if (channel.isError) {
    return <PanelError>{channel.error.message}</PanelError>;
  }

  return children(channel.data);
};

/** A tab's first row: what adds one, then the link to the full page. */
export const TabActions = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-2">{children}</div>
);

/** A link to the full page of what a tab lists, for its filters and bulk actions. */
export const FullPageLink = ({ to, label }: { to: string; label: string }) => {
  const { t } = useTranslation('frontline');

  return (
    <Link to={to} aria-label={label} title={label} className={buttonVariants({ variant: 'ghost' })}>
      <IconExternalLink />
      {t('manage', 'Manage')}
    </Link>
  );
};

/** The Integrations tab: what brings conversations into the channel, and adding more. */
export const ChannelIntegrationsTab = ({ contentId }: TRecordSlotProps) => (
  <WithChannel id={contentId}>{(channel) => <ChannelIntegrations channel={channel} />}</WithChannel>
);

/**
 * The Pipelines tab: the channel's ticket pipelines, each a link to its statuses and SLA, with a
 * link to its tickets beside it. Its admins create one here.
 */
export const ChannelPipelinesTab = ({ contentId }: TRecordSlotProps) => (
  <WithChannel id={contentId}>{(channel) => <PipelineRows channel={channel} />}</WithChannel>
);

const PipelineRows = ({ channel }: { channel: Channel }) => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const { pipelines, isPending } = useChoices();
  const own = pipelines.filter((pipeline) => pipeline.channelId === channel.id);

  return (
    <TabBody>
      <TabActions>
        {channel.canManage && (
          <Button
            variant="secondary"
            onClick={() => openNew(PIPELINE_TYPE, { channelId: channel.id })}
          >
            <IconPlus />
            {t('create-pipeline', 'Create pipeline')}
          </Button>
        )}
        <FullPageLink
          to={channelSettingsPath(channel.id, 'pipelines/all')}
          label={t('manage-channel-pipelines', 'Manage channel pipelines')}
        />
      </TabActions>
      <RecordRows
        loading={isPending}
        empty={own.length === 0}
        none={t(
          'no-channel-pipelines',
          'No pipeline yet. A pipeline turns this channel’s requests into tickets.',
        )}
      >
        {own.map((pipeline) => (
          <RecordRow
            key={pipeline.id}
            record={{ contentType: PIPELINE_TYPE, contentId: pipeline.id }}
            icon={<IconGitBranch />}
            name={pipeline.name}
            action={
              <Link
                to={channelTicketsPath(pipeline.channelId, pipeline.id)}
                className={buttonVariants({ variant: 'ghost' })}
              >
                <IconTicket />
                {t('tickets', 'Tickets')}
              </Link>
            }
          />
        ))}
      </RecordRows>
    </TabBody>
  );
};

/** A member's role, which the channel's admins change in place. */
const RoleSelect = ({ channel, member }: { channel: Channel; member: ChannelMember }) => {
  const { t } = useTranslation('frontline');
  const roles = useRoleNames();
  const setRole = useMutation(orpc.channels.setRole.mutationOptions(useChannelChange()));

  if (!channel.canManage || channel.ownerId) {
    return <span className="px-2 text-sm text-muted-foreground">{roles[member.role]}</span>;
  }

  return (
    <Select
      value={member.role}
      onValueChange={(role) => setRole.mutate({ id: channel.id, userId: member.userId, role })}
    >
      <Select.Trigger
        variant="flush"
        className="w-28"
        aria-label={t('role-of', 'Role: {{role}}', { role: roles[member.role] })}
      >
        <Select.Value />
      </Select.Trigger>
      <Select.Content>
        <Select.Item value="admin">{roles.admin}</Select.Item>
        <Select.Item value="member">{roles.member}</Select.Item>
      </Select.Content>
    </Select>
  );
};

/** One member: who, their role, and for admins, removing them. */
const MemberRow = ({ channel, member }: { channel: Channel; member: ChannelMember }) => {
  const { t } = useTranslation('frontline');
  const { removeMembers } = useRemoveMembers(channel.id);

  return (
    <li className="flex min-h-9 items-center gap-2 px-2">
      <span className="flex min-w-0 flex-1">
        <MemberChip id={member.userId} />
      </span>
      <RoleSelect channel={channel} member={member} />
      {channel.canManage && !channel.ownerId && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('remove', 'Remove')}
          onClick={() => void removeMembers([member.userId])}
        >
          <IconTrash />
        </Button>
      )}
    </li>
  );
};

const MemberRows = ({ channel }: { channel: Channel }) => {
  const { t } = useTranslation('frontline');
  const members = useQuery(orpc.channels.members.queryOptions({ input: { id: channel.id } }));

  return (
    <TabBody>
      <TabActions>
        <AddMembers channel={channel} />
        <FullPageLink
          to={channelSettingsPath(channel.id, 'members/all')}
          label={t('manage-channel-members', 'Manage channel members')}
        />
      </TabActions>
      <RecordRows
        loading={members.isPending}
        error={members.error}
        empty={members.data?.length === 0}
      >
        {members.data?.map((member) => (
          <MemberRow key={member.userId} channel={channel} member={member} />
        ))}
      </RecordRows>
    </TabBody>
  );
};

/**
 * The Members tab: who works the channel's conversations and tickets, and as what. Admins add
 * teammates, change roles and remove them here.
 */
export const ChannelMembersTab = ({ contentId }: TRecordSlotProps) => (
  <WithChannel id={contentId}>{(channel) => <MemberRows channel={channel} />}</WithChannel>
);

export const TemplateRows = ({ channel, full = false }: { channel: Channel; full?: boolean }) => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const create = () => openNew(RESPONSE_TEMPLATE_TYPE, { channelId: channel.id });
  const templates = useQuery({ ...templatesQuery(channel.id), enabled: !full });
  const rows = templates.data?.templates ?? [];

  return (
    <TabBody>
      <TabActions>
        {channel.canManage && (
          <Button variant="secondary" onClick={create}>
            <IconPlus />
            {t('create', 'Create')}
          </Button>
        )}
        <FullPageLink
          to={channelSettingsPath(channel.id, 'templates/all')}
          label={t('manage-channel-response-templates', 'Manage channel response templates')}
        />
      </TabActions>
      {full ? (
        <div className="flex h-128 flex-col">
          <TemplatesTable channel={channel} onCreate={create} />
        </div>
      ) : (
        <RecordRows
          loading={templates.isPending}
          error={templates.error}
          empty={rows.length === 0}
          none={t(
            'response-templates-description',
            'Saved replies that members of this channel insert into a conversation.',
          )}
        >
          {rows.map((template) => (
            <RecordRow
              key={template.id}
              record={{ contentType: RESPONSE_TEMPLATE_TYPE, contentId: template.id }}
              icon={<IconMessageReply />}
              name={template.name}
            />
          ))}
        </RecordRows>
      )}
    </TabBody>
  );
};

/** The Response templates tab: the saved replies the channel's members insert, newest first. */
export const ChannelTemplatesTab = ({ contentId }: TRecordSlotProps) => (
  <WithChannel id={contentId}>{(channel) => <TemplateRows channel={channel} />}</WithChannel>
);

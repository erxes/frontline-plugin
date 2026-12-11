import { memberQueries } from '@erxes/core-contract/client';
import {
  IconAlignLeft,
  IconCalendarPlus,
  IconCircles,
  IconFileDescription,
  IconForms,
  IconInbox,
  IconMessageReply,
  IconPlugConnected,
  IconGitBranch,
  IconTrash,
  IconUser,
  IconUsers,
} from '@tabler/icons-react';
import {
  Button,
  buttonVariants,
  cn,
  IconComponent,
  ListFilter,
  memberName,
  PageContainer,
  RecordTable,
  type RecordTableColumnDef,
  RecordTableInlineCell,
  type TListFilterField,
  useMembersById,
  useOpenRecord,
  ViewBar,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { FORMS_PATH } from '@/forms/useForms.ts';
import { MemberLine, PersonAvatar } from '~/shared/Person.tsx';
import { CHANNEL_TYPE } from '~/plugin.ts';
import { channelPath, channelSettingsPath } from '~/shared/channelScope.ts';
import { channelRule, listPath } from '~/shared/listPath.ts';
import { orpc } from '~/orpc.ts';
import { FRESH_MS } from '~/shared/reference.ts';
import { useQuery } from '@tanstack/react-query';
import { CreateButton, ListEmpty } from '~/shared/List.tsx';
import { DeleteButton, RowActions, SelectionBar, TextCell } from '~/shared/Records.tsx';
import { column as columnOf, CountCell, DateCell, Rows } from '~/shared/Table.tsx';
import { IntegrationBadges } from './ChannelIntegrations.tsx';
import { ChannelsHeader } from './ChannelsHeader.tsx';
import { type Channel, useChannels, useDeleteChannels } from './useChannels.ts';

const column = columnOf<Channel>;

/**
 * The channel's icon and name, opening its settings. A channel without an
 * icon of its own shows the channels icon, as the sidebar does.
 */
const NameCell = ({ channel }: { channel: Channel }) => (
  <RecordTableInlineCell>
    <Link
      to={channelSettingsPath(channel.id)}
      className={cn(buttonVariants({ variant: 'ghost' }), 'w-full justify-start')}
    >
      {channel.icon ? <IconComponent name={channel.icon} /> : <IconCircles />}
      <span className="truncate">{channel.name}</span>
    </Link>
  </RecordTableInlineCell>
);

const MoreCell = ({ channel }: { channel: Channel }) => {
  const { t } = useTranslation('frontline');
  const { deleteChannels } = useDeleteChannels();

  if (!channel.canManage) return null;

  return (
    <RowActions
      label={t('channel-actions', 'Actions for {{name}}', { name: channel.name })}
      actions={[
        {
          value: 'delete',
          icon: <IconTrash />,
          label: t('delete', 'Delete'),
          onSelect: () => void deleteChannels([channel.id]),
        },
      ]}
    />
  );
};

/** The first members' avatars, then how many more. */
const MemberAvatars = ({ ids }: { ids: string[] }) => {
  const shown = ids.slice(0, 4);
  const members = useMembersById(shown, memberQueries);

  return (
    <RecordTableInlineCell>
      <span className="flex gap-0.5">
        {shown.map((id) => {
          const member = members.get(id);
          const name = member ? memberName(member) : '';

          return (
            <span key={id} title={name}>
              <PersonAvatar name={name} src={member?.avatarUrl} size="lg" />
            </span>
          );
        })}
      </span>
      {ids.length > shown.length && (
        <span className="text-muted-foreground text-xs">+{ids.length - shown.length}</span>
      )}
    </RecordTableInlineCell>
  );
};

/** Each channel's unread conversations, by id: those the member works in. */
const useUnread = () => {
  const counts = useQuery(
    orpc.conversations.counts.queryOptions({ input: {}, staleTime: FRESH_MS, retry: false }),
  ).data;

  return new Map(counts?.channels.map((channel) => [channel.id, channel.unread]));
};

const useColumns = (): RecordTableColumnDef<Channel>[] => {
  const { t } = useTranslation('frontline');
  const unread = useUnread();

  return [
    {
      id: 'more',
      header: () => <RecordTable.ColumnSelector />,
      cell: ({ row }) => <MoreCell channel={row.original} />,
      size: 33,
    },
    RecordTable.checkboxColumnOf<Channel>(),
    column('name', t('name', 'Name'), IconAlignLeft, 220, (channel) => (
      <NameCell channel={channel} />
    )),
    // The inbox narrowed to the channel, where its unread conversations wait.
    column('unread', t('unread', 'Unread'), IconInbox, 90, (channel) => (
      <CountCell to={channelPath(channel.id, 'inbox')} count={unread.get(channel.id) ?? 0} />
    )),
    column('integrations', t('integrations', 'Integrations'), IconPlugConnected, 220, (channel) => (
      <IntegrationBadges channelId={channel.id} />
    )),
    // Each count leads to the list of what it counts, as the knowledge base's topics do.
    column('pipelineCount', t('pipelines', 'Pipelines'), IconGitBranch, 110, (channel) => (
      <CountCell
        to={channelSettingsPath(channel.id, 'pipelines/all')}
        count={channel.pipelineCount}
      />
    )),
    column('formCount', t('forms', 'Forms'), IconForms, 100, (channel) => (
      <CountCell to={listPath(FORMS_PATH, channelRule(channel.id))} count={channel.formCount} />
    )),
    column(
      'templateCount',
      t('response-templates', 'Response templates'),
      IconMessageReply,
      170,
      (channel) => (
        <CountCell
          to={channelSettingsPath(channel.id, 'templates/all')}
          count={channel.templateCount}
        />
      ),
    ),
    column('members', t('members', 'Members'), IconUsers, 140, (channel) => (
      <MemberAvatars ids={channel.memberIds} />
    )),
    column('description', t('description', 'Description'), IconFileDescription, 260, (channel) => (
      <TextCell value={channel.description} />
    )),
    column('createdBy', t('created-by', 'Created by'), IconUser, 180, (channel) => (
      <RecordTableInlineCell>
        <MemberLine id={channel.createdBy} />
      </RecordTableInlineCell>
    )),
    column('createdAt', t('created-at', 'Created at'), IconCalendarPlus, 130, (channel) => (
      <DateCell date={channel.createdAt} />
    )),
  ];
};

/** Deletes the selected channels from the bar under the table. */
const ChannelsCommandBar = () => {
  const { deleteChannels, isPending } = useDeleteChannels();

  return (
    <SelectionBar>
      {(selected, clear) => (
        <DeleteButton disabled={isPending} onClick={() => void deleteChannels(selected, clear)} />
      )}
    </SelectionBar>
  );
};

const useFields = (): TListFilterField[] => {
  const { t } = useTranslation('frontline');

  return [
    { path: 'subject.name', label: t('name', 'Name'), type: 'text', icon: IconAlignLeft },
    {
      path: 'subject.description',
      label: t('description', 'Description'),
      type: 'text',
      icon: IconFileDescription,
    },
    { path: 'subject.memberIds', label: t('members', 'Members'), type: 'member', icon: IconUsers },
    { path: 'subject.createdBy', label: t('created-by', 'Created by'), type: 'member' },
    {
      path: 'subject.pipelineCount',
      label: t('pipelines', 'Pipelines'),
      type: 'number',
      icon: IconGitBranch,
    },
    { path: 'subject.formCount', label: t('forms', 'Forms'), type: 'number', icon: IconForms },
    {
      path: 'subject.templateCount',
      label: t('response-templates', 'Response templates'),
      type: 'number',
      icon: IconMessageReply,
    },
    {
      path: 'subject.createdAt',
      label: t('created-at', 'Created at'),
      type: 'date',
      icon: IconCalendarPlus,
    },
  ];
};

/**
 * The channels the member works in, by name, under core's list bar: the filter (`F`) on the
 * fields above, whose rules the API applies (`api/src/modules/channels/channels.ts`). A channel
 * opens in core's side panel; Create channel opens a new one there.
 */
export const ChannelsPage = () => {
  const { t } = useTranslation('frontline');
  const { openNew } = useOpenRecord();
  const { data, isPending, error } = useChannels();
  const channels = data?.channels ?? [];
  const columns = useColumns();

  const create = () => openNew(CHANNEL_TYPE);

  return (
    <PageContainer>
      <ChannelsHeader>
        <CreateButton
          allowed={data?.canCreate ?? false}
          label={t('create-channel', 'Create channel')}
          onClick={create}
        />
      </ChannelsHeader>
      <ViewBar allLabel={t('all-channels', 'All channels')}>
        <ListFilter
          id="frontline-channels"
          fields={useFields()}
          members={memberQueries}
          totalCount={isPending ? undefined : channels.length}
        />
      </ViewBar>
      {error ? (
        <p className="m-3 text-sm text-destructive-text">{error.message}</p>
      ) : !isPending && channels.length === 0 ? (
        <ListEmpty
          icon={<IconCircles />}
          title={t('no-channels-yet', 'No channels yet')}
          description={t(
            'no-channels-description',
            'A channel groups the inboxes, pipelines and members a team works with.',
          )}
          action={
            data?.canCreate && (
              <Button onClick={create}>{t('create-channel', 'Create channel')}</Button>
            )
          }
        />
      ) : (
        <RecordTable.Provider
          tableId="frontline_channels"
          columns={columns}
          data={channels}
          stickyColumns={['more', 'checkbox', 'name']}
          className="m-3"
        >
          <Rows isPending={isPending} />
          <ChannelsCommandBar />
        </RecordTable.Provider>
      )}
    </PageContainer>
  );
};

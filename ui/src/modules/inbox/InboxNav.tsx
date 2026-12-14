import {
  IconAlarm,
  IconAt,
  IconClockExclamation,
  IconInbox,
  IconUserCheck,
  IconUserOff,
  IconUsers,
} from '@tabler/icons-react';
import { Sidebar, type TConditionRule, useListFilterParams } from 'erxes-ui';
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { channelOfPath, channelPath } from '~/shared/channelScope.ts';
import { useInboxes, useInboxCounts } from '~/shared/inboxes.ts';
import { RetryButton } from '~/shared/List.tsx';
import { INBOX_PATH } from '~/shared/listPath.ts';
import { NavSkeleton } from '~/shared/NavSkeleton.tsx';
import { useCan } from '~/shared/permissions.ts';
import { ChannelItem, Channels } from './ChannelNav.tsx';
import { Count, FilterLink, NavGroup, usePrefetchInbox } from './navLinks.tsx';
import { useLastInbox } from './inboxLocation.ts';
import { type Counts, useInboxSignal } from './queries.ts';
import { useArrivalSound } from './useArrivalSound.ts';

/** The work queues, as the old inbox's sidebar had them, and the replies past their target. */
const Queues = ({ counts, path }: { counts?: Counts; path: string }) => {
  const { t } = useTranslation('frontline');

  const queues: {
    name: string;
    icon: ComponentType;
    rule: TConditionRule;
    count: number | undefined;
    label?: string;
  }[] = [
    {
      name: t('assigned-to-me', 'Assigned to me'),
      icon: IconUserCheck,
      rule: { path: 'subject.assigneeId', op: 'in', value: ['me'] },
      count: counts?.assignedToMe,
    },
    {
      name: t('mentions', 'Mentions'),
      icon: IconAt,
      rule: { path: 'subject.mentionedUserIds', op: 'in', value: ['me'] },
      count: counts?.mentioned,
    },
    {
      name: t('participated', 'Participated'),
      icon: IconUsers,
      rule: { path: 'subject.participantIds', op: 'in', value: ['me'] },
      count: counts?.participated,
    },
    {
      name: t('unassigned', 'Unassigned'),
      icon: IconUserOff,
      rule: { path: 'subject.assigneeId', op: 'not_exists' },
      count: counts?.unassigned,
    },
    {
      name: t('awaiting-response', 'Awaiting response'),
      icon: IconClockExclamation,
      rule: { path: 'subject.customerRespondedLast', op: 'eq', value: true },
      count: counts?.awaitingResponse,
    },
    {
      name: t('reply-overdue', 'Reply overdue'),
      icon: IconAlarm,
      rule: { path: 'subject.replyOverdue', op: 'eq', value: true },
      count: counts?.overdue,
      label: t('overdue-count', '{{count}} overdue', { count: counts?.overdue }),
    },
  ];

  return (
    <NavGroup
      id="queue"
      label={
        path === INBOX_PATH ? t('work-queue', 'Work queue') : t('channel-queue', 'Channel queue')
      }
    >
      {queues.map(({ name, icon: Icon, rule, count, label }) => (
        <FilterLink
          path={path}
          label={label}
          key={name}
          name={name}
          icon={<Icon />}
          rule={rule}
          count={count}
        />
      ))}
    </NavGroup>
  );
};

const InboxLink = ({
  name,
  count,
  to,
  active,
}: {
  name: string;
  count?: number;
  to: string;
  active?: boolean;
}) => {
  const prefetch = usePrefetchInbox();

  return (
    <Sidebar.MenuItem>
      <Sidebar.MenuButton
        isActive={active}
        render={<Link to={to} aria-current={active ? 'page' : undefined} {...prefetch(to)} />}
      >
        <IconInbox />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <Count count={count} />
      </Sidebar.MenuButton>
    </Sidebar.MenuItem>
  );
};

/** The app switcher takes a member back to the last team they could open. */
export const InboxNav = () => {
  const { t } = useTranslation('frontline');
  const main = useCan()('inboxAll');
  const inboxes = useInboxes();
  const last = useLastInbox(inboxes.error ? [] : inboxes.data);
  const first = inboxes.data?.[0];
  const team = last?.id ?? (main ? undefined : first?.id);
  const counts = useInboxCounts().data;

  useInboxSignal();
  useArrivalSound();

  if (!main && (!team || inboxes.error)) return null;
  const to = last?.to ?? (team ? channelPath(team, 'inbox') : INBOX_PATH);

  return (
    <InboxLink
      name={t('inbox', 'Inbox')}
      to={to}
      count={team ? counts?.channels.find(({ id }) => id === team)?.unread : counts?.unread}
    />
  );
};

/** Always build links from permitted inboxes. Badges can arrive later or fail independently. */
export const InboxGroups = () => {
  const { t } = useTranslation('frontline');
  const { pathname } = useLocation();
  const { filter, search } = useListFilterParams();
  const main = useCan()('inboxAll');
  const inboxes = useInboxes();
  const channels = inboxes.error ? [] : (inboxes.data ?? []);
  const personal = channels.find((channel) => channel.personal);
  const current = channels.find((channel) => channel.id === channelOfPath(pathname));
  const counts = useInboxCounts(main ? undefined : (current?.id ?? null)).data;
  const badges = new Map(counts?.channels.map((channel) => [channel.id, channel]));
  const queuePath = main ? INBOX_PATH : current && channelPath(current.id, 'inbox');

  useInboxSignal();
  useArrivalSound();

  return (
    <>
      <Sidebar.Group variant="flush">
        <Sidebar.Menu aria-label={t('inbox', 'Inbox')}>
          {main && (
            <InboxLink
              name={t('team-inbox', 'Team inbox')}
              to={INBOX_PATH}
              active={pathname === INBOX_PATH && !filter && !search}
              count={counts?.unread}
            />
          )}
          {personal && <ChannelItem channel={personal} badge={badges.get(personal.id)} />}
        </Sidebar.Menu>
      </Sidebar.Group>
      {queuePath && <Queues counts={counts} path={queuePath} />}
      {inboxes.isPending ? (
        <NavSkeleton />
      ) : inboxes.error ? (
        <RetryButton error={inboxes.error} retry={() => void inboxes.refetch()} />
      ) : (
        <Channels
          channels={channels.filter((channel) => !channel.personal)}
          badges={badges}
          hasPersonal={Boolean(personal)}
        />
      )}
    </>
  );
};

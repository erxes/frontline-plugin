import {
  IconAlarm,
  IconAt,
  IconClockExclamation,
  IconInbox,
  IconUserCheck,
  IconUserOff,
} from '@tabler/icons-react';
import { Sidebar, type TConditionRule } from 'erxes-ui';
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { INBOX_PATH } from '~/shared/listPath.ts';
import { KindIcon, useKindNames } from '~/shared/kinds.tsx';
import { NavSkeleton } from '~/shared/NavSkeleton.tsx';
import { useCan } from '~/shared/permissions.ts';
import { Channels } from './ChannelNav.tsx';
import { Count, FilterLink, NavGroup, usePrefetchInbox } from './navLinks.tsx';
import { type InboxCounts as Counts, useInboxCounts, useInboxSignal } from './queries.ts';
import { useArrivalSound } from './useArrivalSound.ts';

/** The work queues, as the old inbox's sidebar had them, and the replies past their target. */
const Queues = ({ counts }: { counts: Counts }) => {
  const { t } = useTranslation('frontline');

  const queues: { name: string; icon: ComponentType; rule: TConditionRule; count: number }[] = [
    {
      name: t('assigned-to-me', 'Assigned to me'),
      icon: IconUserCheck,
      rule: { path: 'subject.assigneeId', op: 'in', value: ['me'] },
      count: counts.assignedToMe,
    },
    {
      name: t('mentions', 'Mentions'),
      icon: IconAt,
      rule: { path: 'subject.mentionedUserIds', op: 'in', value: ['me'] },
      count: counts.mentioned,
    },
    {
      name: t('unassigned', 'Unassigned'),
      icon: IconUserOff,
      rule: { path: 'subject.assigneeId', op: 'not_exists' },
      count: counts.unassigned,
    },
    {
      name: t('awaiting-response', 'Awaiting response'),
      icon: IconClockExclamation,
      rule: { path: 'subject.customerRespondedLast', op: 'eq', value: true },
      count: counts.awaitingResponse,
    },
    {
      name: t('reply-overdue', 'Reply overdue'),
      icon: IconAlarm,
      rule: { path: 'subject.replyOverdue', op: 'eq', value: true },
      count: counts.overdue,
    },
  ];

  return (
    <NavGroup id="queue" label={t('work-queue', 'Work queue')}>
      {queues.map(({ name, icon: Icon, rule, count }) => (
        <FilterLink key={name} name={name} icon={<Icon />} rule={rule} count={count} />
      ))}
    </NavGroup>
  );
};

/**
 * Each kind of integration in the channels the member sees, such as Messenger or Phone, with what
 * waits unread in it: its link filters the inbox to that kind, as the old sidebar's integration
 * filter did.
 */
const Kinds = ({ counts }: { counts: Counts }) => {
  const { t } = useTranslation('frontline');
  const names = useKindNames();

  if (counts.kinds.length === 0) return null;

  return (
    <NavGroup id="kinds" label={t('integrations', 'Integrations')}>
      {counts.kinds.map(({ kind, unread }) => (
        <FilterLink
          key={kind}
          name={names[kind] ?? kind}
          icon={<KindIcon kind={kind} />}
          rule={{ path: 'subject.kind', op: 'in', value: [kind] }}
          count={unread}
        />
      ))}
    </NavGroup>
  );
};

/**
 * The main Inbox in Frontline's sidebar, with the count of what waits unread for the member, for
 * one who may use it.
 */
export const InboxNav = () => {
  const { t } = useTranslation('frontline');
  const { pathname } = useLocation();
  const counts = useInboxCounts().data;
  const prefetch = usePrefetchInbox();

  return (
    <Sidebar.MenuItem>
      <Sidebar.MenuButton
        isActive={pathname.startsWith(INBOX_PATH)}
        render={<Link to={INBOX_PATH} {...prefetch(INBOX_PATH)} />}
      >
        <IconInbox />
        <span className="min-w-0 flex-1 truncate">{t('inbox', 'Inbox')}</span>
        <Count count={counts?.unread ?? 0} />
      </Sidebar.MenuButton>
    </Sidebar.MenuItem>
  );
};

/**
 * The groups under Inbox and Tickets: the member's channels first, their own inbox among them,
 * each a place to work inside, then, for a member who may use the main inbox, the work queues and
 * integration kinds across every channel. Each shows how many conversations wait unread, kept
 * live: the layout shows them on every page, so they keep the inbox live for all of them. A member
 * who can't use the inbox gets none of them, once the API refuses; until the counts come, the
 * groups' outline shows.
 */
export const InboxGroups = () => {
  const { data: counts, isPending } = useInboxCounts();
  const can = useCan();

  useInboxSignal();
  useArrivalSound();

  if (isPending) return <NavSkeleton />;

  if (!counts) return null;

  return (
    <>
      <Channels
        channels={counts.channels.filter((channel) => !channel.personal)}
        personal={counts.channels.find((channel) => channel.personal)}
      />
      {can('inboxAll') && (
        <>
          <Queues counts={counts} />
          <Kinds counts={counts} />
        </>
      )}
    </>
  );
};

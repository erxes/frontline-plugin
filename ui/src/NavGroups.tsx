import {
  IconBrandFacebook,
  IconChartBar,
  IconChartHistogram,
  IconChevronDown,
  IconDialpad,
  IconHistory,
  IconListDetails,
  IconPhone,
  IconPhoneCall,
  IconRobot,
  IconTicket,
  type Icon,
} from '@tabler/icons-react';
import { cn, Sidebar } from 'erxes-ui';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { PLUGIN } from '~/plugin.ts';
import { type Permission, useCan } from '~/shared/permissions.ts';
import { CallCounts, type CallCountBadges } from '@/calls/CallCounts.tsx';
import { InboxGroups, InboxNav } from '@/inbox/InboxNav.tsx';
import { TicketsNav } from '@/tickets/TicketsNav.tsx';

const CALLS = `/${PLUGIN}/calls`;
const REPORTS = `/${PLUGIN}/reports`;

/**
 * A group of sidebar links under a heading that folds them away, open while one of them is. A link
 * may end with a count.
 */
const NavGroup = ({
  icon: GroupIcon,
  name,
  items,
}: {
  icon: Icon;
  name: string;
  items: {
    name: string;
    to: string;
    icon: Icon;
    exact?: boolean;
    can: Permission;
    count?: ReactNode;
  }[];
}) => {
  const { pathname } = useLocation();
  const can = useCan();
  const shown = items.filter((item) => can(item.can));

  const isAt = ({ to, exact }: { to: string; exact?: boolean }) =>
    pathname === to || (!exact && pathname.startsWith(`${to}/`));

  // Folded until the member opens it or is on one of its pages, so the sidebar stays short.
  const [toggled, setOpen] = useState<boolean | null>(null);
  const open = toggled ?? shown.some(isAt);

  if (shown.length === 0) return null;

  return (
    <Sidebar.MenuItem>
      <Sidebar.MenuButton isActive={!open && shown.some(isAt)} onClick={() => setOpen(!open)}>
        <GroupIcon />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <IconChevronDown
          className={cn('size-4 text-muted-foreground transition-transform', !open && '-rotate-90')}
        />
      </Sidebar.MenuButton>
      {open && (
        <Sidebar.Sub>
          {shown.map((item) => (
            <Sidebar.SubItem key={item.to}>
              <Sidebar.SubButton isActive={isAt(item)} render={<Link to={item.to} />}>
                <item.icon />
                <span>{item.name}</span>
                {item.count}
              </Sidebar.SubButton>
            </Sidebar.SubItem>
          ))}
        </Sidebar.Sub>
      )}
    </Sidebar.MenuItem>
  );
};

/**
 * The Calls group: the member's phone, the call history, who to call back and the queues, the
 * last three with their counts once they load.
 */
const CallsGroup = ({ counts }: { counts?: CallCountBadges }) => {
  const { t } = useTranslation('frontline');

  return (
    <NavGroup
      icon={IconPhone}
      name={t('calls', 'Calls')}
      items={[
        { name: t('softphone', 'Phone'), to: `${CALLS}/phone`, icon: IconDialpad, can: 'callView' },
        {
          name: t('history', 'History'),
          to: `${CALLS}/history`,
          icon: IconHistory,
          can: 'callView',
          count: counts?.history,
        },
        {
          name: t('callbacks', 'Callbacks'),
          to: `${CALLS}/callbacks`,
          icon: IconPhoneCall,
          can: 'callView',
          count: counts?.callbacks,
        },
        {
          name: t('queues', 'Queues'),
          to: `${CALLS}/queues`,
          icon: IconListDetails,
          can: 'callView',
          count: counts?.queues,
        },
      ]}
    />
  );
};

/**
 * The Reports group: the overview of conversations, then tickets, Facebook and calls, named as the
 * old pages were, and the AI agents, apart from the Tickets and Calls modules' own links.
 */
const ReportsGroup = () => {
  const { t } = useTranslation('frontline');

  return (
    <NavGroup
      icon={IconChartBar}
      name={t('reports', 'Reports')}
      items={[
        {
          name: t('frontline-overview', 'Overview'),
          to: REPORTS,
          icon: IconChartHistogram,
          exact: true,
          can: 'inboxView',
        },
        {
          name: t('ticket', 'Ticket'),
          to: `${REPORTS}/ticket`,
          icon: IconTicket,
          can: 'channelView',
        },
        {
          name: t('facebook-and-instagram', 'Facebook and Instagram'),
          to: `${REPORTS}/facebook`,
          icon: IconBrandFacebook,
          can: 'inboxView',
        },
        {
          name: t('call-center', 'Call center'),
          to: `${REPORTS}/call`,
          icon: IconPhone,
          can: 'callView',
        },
        {
          name: t('ai-agents', 'AI agents'),
          to: `${REPORTS}/agents`,
          icon: IconRobot,
          can: 'inboxView',
        },
      ]}
    />
  );
};

export const AppLinks = ({ children }: { children: ReactNode }) => {
  const { pathname } = useLocation();
  const inbox = /\/inbox\/?$/.test(pathname);
  const { t } = useTranslation('frontline');
  const can = useCan();
  const tickets = can('channelView') && <TicketsNav />;

  return (
    <>
      {inbox && can('inboxView') ? (
        <InboxGroups>{tickets}</InboxGroups>
      ) : (
        <Sidebar.Group variant="flush">
          <Sidebar.GroupContent>
            <Sidebar.Menu>
              {can('inboxView') && <InboxNav />}
              {tickets}
            </Sidebar.Menu>
          </Sidebar.GroupContent>
        </Sidebar.Group>
      )}
      <Sidebar.Group variant="compact">
        <Sidebar.GroupLabel>{t('tools', 'Tools')}</Sidebar.GroupLabel>
        <Sidebar.GroupContent>
          <Sidebar.Menu aria-label={t('tools', 'Tools')}>
            {children}
            <ReportsGroup />
            <CallCounts>{(counts) => <CallsGroup counts={counts} />}</CallCounts>
          </Sidebar.Menu>
        </Sidebar.GroupContent>
      </Sidebar.Group>
    </>
  );
};

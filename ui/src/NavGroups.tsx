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
  IconTicket,
  type Icon,
} from '@tabler/icons-react';
import { cn, Sidebar } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { PLUGIN } from '~/plugin.ts';
import { type Permission, useCan } from '~/shared/permissions.ts';

const CALLS = `/${PLUGIN}/calls`;
const REPORTS = `/${PLUGIN}/reports`;

/** A group of sidebar links under a heading that folds them away, open while one of them is. */
const NavGroup = ({
  icon: GroupIcon,
  name,
  items,
}: {
  icon: Icon;
  name: string;
  items: { name: string; to: string; icon: Icon; exact?: boolean; can: Permission }[];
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
              </Sidebar.SubButton>
            </Sidebar.SubItem>
          ))}
        </Sidebar.Sub>
      )}
    </Sidebar.MenuItem>
  );
};

/** The Calls group: the member's phone, the call history, who to call back and the queues. */
export const CallsGroup = () => {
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
        },
        {
          name: t('callbacks', 'Callbacks'),
          to: `${CALLS}/callbacks`,
          icon: IconPhoneCall,
          can: 'callView',
        },
        {
          name: t('queues', 'Queues'),
          to: `${CALLS}/queues`,
          icon: IconListDetails,
          can: 'callView',
        },
      ]}
    />
  );
};

/**
 * The Reports group: the overview of conversations, then tickets, Facebook and calls, named as the
 * old pages were, apart from the Tickets and Calls modules' own links.
 */
export const ReportsGroup = () => {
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
      ]}
    />
  );
};

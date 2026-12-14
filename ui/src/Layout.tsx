import {
  IconBook,
  IconChecklist,
  IconChevronLeft,
  IconCircles,
  IconForms,
  IconHelpCircle,
  IconInbox,
  IconRobot,
  IconSettings,
  IconSitemap,
  IconTag,
  IconTicket,
  type Icon,
} from '@tabler/icons-react';
import {
  AppLayout,
  AppLayoutFooterLink,
  NavigationMenuLinkItem,
  Sidebar,
  Skeleton,
} from 'erxes-ui';
import { lazy, type ReactNode, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Outlet } from 'react-router-dom';
import { withText } from '~/i18n/withText.ts';
import { CallsGroup, ReportsGroup } from '~/NavGroups.tsx';
import { NavSkeleton } from '~/shared/NavSkeleton.tsx';
import { type Permission, useCan } from '~/shared/permissions.ts';
import { PLUGIN, TICKET_FIELDS } from '~/plugin.ts';

const ROOT = `/${PLUGIN}`;
const SETTINGS = `${ROOT}/settings`;

// The inbox's count, queues and channels, the ticket pipelines and the calls' counts load with
// the API client, after the page module.
const InboxNav = lazy(async () => ({ default: (await import('@/nav.ts')).InboxNav }));

const InboxGroups = lazy(async () => ({ default: (await import('@/nav.ts')).InboxGroups }));

const TicketsNav = lazy(async () => ({ default: (await import('@/nav.ts')).TicketsNav }));

const CallCounts = lazy(async () => ({ default: (await import('@/nav.ts')).CallCounts }));

/** The open page, with a placeholder while a lazy one loads. */
const Page = () => (
  <Suspense fallback={<Skeleton className="m-3 h-40" />}>
    <Outlet />
  </Suspense>
);

// The Mongolian text is its own chunk, loaded beside the page's. Words the text holds wait for it,
// so none shows in English first; the page and its chunk don't wait behind it.
const Texted = lazy(
  withText(async () => ({ default: ({ children }: { children: ReactNode }) => children })),
);

/** `children` once the Mongolian text is in, nothing before. */
const WithText = ({ children }: { children: ReactNode }) => (
  <Suspense fallback={null}>
    <Texted>{children}</Texted>
  </Suspense>
);

/**
 * A sidebar link: where it leads, its text's key and English, its icon, and the permissions any
 * one of which shows it; none for core's own pages.
 */
type NavLink = [to: string, key: string, text: string, icon: Icon, can?: Permission[]];

/** The sidebar links of `items` the member may open. */
const Links = ({ items }: { items: NavLink[] }) => {
  const { t } = useTranslation('frontline');
  const can = useCan();

  return items
    .filter(([, , , , needs]) => !needs || can(...needs))
    .map(([to, key, text, icon]) => (
      <NavigationMenuLinkItem key={to} to={to} name={t(key, text)} icon={icon} />
    ));
};

const MODULES: NavLink[] = [
  [`${ROOT}/forms`, 'forms', 'Forms', IconForms, ['channelView']],
  [`${ROOT}/surveys`, 'surveys', 'Surveys', IconChecklist, ['channelView']],
  [`${ROOT}/knowledgebase`, 'knowledge-base', 'Knowledge base', IconBook, ['kbView']],
  [`${ROOT}/agents`, 'ai-agents', 'AI agents', IconRobot, ['integrationView']],
  [`${ROOT}/help-centers`, 'help-centers', 'Help centers', IconHelpCircle, ['helpCenterView']],
];

const SETTINGS_PAGES: NavLink[] = [
  [`${SETTINGS}/channels`, 'channels', 'Channels', IconCircles, ['channelView']],
  [`${SETTINGS}/tags`, 'tags', 'Tags', IconTag, ['channelView', 'inboxView', 'settingsManage']],
  // Core keeps them and ticket fields, at its own Settings › Structure and › Data model.
  ['/settings/structure', 'structure', 'Structure', IconSitemap],
  [`/settings/data-model/fields/${TICKET_FIELDS}`, 'ticket-fields', 'Ticket fields', IconForms],
];

/**
 * The app sidebar, in the order a member works: the inbox and tickets with their counts, then the
 * work queues, their own inbox and their channels, then the tools around them (forms, surveys,
 * knowledge base, help centers, reports and calls).
 */
const FrontlineSidebar = () => {
  const { t } = useTranslation('frontline');
  const can = useCan();

  return (
    <>
      <Sidebar.Group variant="flush">
        <Sidebar.GroupContent>
          <Sidebar.Menu>
            {can('inboxAll') && (
              <Suspense
                fallback={
                  <NavigationMenuLinkItem
                    to={`${ROOT}/inbox`}
                    name={t('inbox', 'Inbox')}
                    icon={IconInbox}
                  />
                }
              >
                <InboxNav />
              </Suspense>
            )}
            {can('channelView') && (
              <Suspense
                fallback={
                  <NavigationMenuLinkItem
                    to={`${ROOT}/tickets`}
                    name={t('tickets', 'Tickets')}
                    icon={IconTicket}
                  />
                }
              >
                <TicketsNav />
              </Suspense>
            )}
          </Sidebar.Menu>
        </Sidebar.GroupContent>
      </Sidebar.Group>
      <Suspense fallback={<NavSkeleton />}>
        <InboxGroups />
      </Suspense>
      <Sidebar.Group variant="compact">
        <Sidebar.GroupLabel>{t('tools', 'Tools')}</Sidebar.GroupLabel>
        <Sidebar.GroupContent>
          <Sidebar.Menu aria-label={t('tools', 'Tools')}>
            <Links items={MODULES} />
            <ReportsGroup />
            <Suspense fallback={<CallsGroup />}>
              <CallCounts>{(counts) => <CallsGroup counts={counts} />}</CallCounts>
            </Suspense>
          </Sidebar.Menu>
        </Sidebar.GroupContent>
      </Sidebar.Group>
    </>
  );
};

/** Settings, pinned at the foot of the app sidebar. */
const SettingsLink = () => {
  const { t } = useTranslation('frontline');
  const can = useCan();

  if (!can('channelView', 'settingsManage')) return null;

  return <AppLayoutFooterLink to={SETTINGS} name={t('settings', 'Settings')} icon={IconSettings} />;
};

/**
 * Frontline's pages, as core's Contacts and Products draw theirs: the app sidebar, Settings
 * pinned at its foot, and the open page. The title is `./config`'s word, so it shows at once.
 */
export const FrontlineLayout = () => {
  const { t } = useTranslation('frontline');

  return (
    <AppLayout
      id={PLUGIN}
      title={t('frontline', 'Frontline')}
      footer={
        <WithText>
          <SettingsLink />
        </WithText>
      }
      sidebar={
        <WithText>
          <FrontlineSidebar />
        </WithText>
      }
    >
      <Page />
    </AppLayout>
  );
};

/** The settings sidebar: Exit settings back to the app, then each settings page. */
const SettingsSidebar = () => {
  const { t } = useTranslation('frontline');

  return (
    <>
      <Sidebar.Header variant="sticky">
        <Sidebar.Menu>
          <Sidebar.MenuItem>
            <Sidebar.MenuButton render={<Link to={`${ROOT}/inbox`} />}>
              <IconChevronLeft />
              <span>{t('exit-settings', 'Exit settings')}</span>
            </Sidebar.MenuButton>
          </Sidebar.MenuItem>
        </Sidebar.Menu>
      </Sidebar.Header>
      <Sidebar.Content>
        <Sidebar.Group>
          <Sidebar.GroupContent>
            <Sidebar.Menu>
              <Links items={SETTINGS_PAGES} />
            </Sidebar.Menu>
          </Sidebar.GroupContent>
        </Sidebar.Group>
      </Sidebar.Content>
    </>
  );
};

/** The settings title, in the member's language. */
const SettingsTitle = () => {
  const { t } = useTranslation('frontline');

  return t('frontline-settings', 'Frontline settings');
};

/**
 * Frontline's settings, as core's `AppSettingsLayout` draws an app's: a sidebar of only them,
 * with Exit settings back to the app. Its title names the settings, so no group heading.
 */
export const SettingsLayout = () => (
  <AppLayout
    id={`${PLUGIN}-settings`}
    title={
      <WithText>
        <SettingsTitle />
      </WithText>
    }
    sidebar={
      <WithText>
        <SettingsSidebar />
      </WithText>
    }
  >
    <Page />
  </AppLayout>
);

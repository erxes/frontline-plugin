import {
  IconBook,
  IconChecklist,
  IconChevronLeft,
  IconCircles,
  IconForms,
  IconHelpCircle,
  IconRobot,
  IconSettings,
  IconSitemap,
  IconTag,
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
import { NavSkeleton } from '~/shared/NavSkeleton.tsx';
import { type Permission, useCan } from '~/shared/permissions.ts';
import { PLUGIN, TICKET_FIELDS } from '~/plugin.ts';

const ROOT = `/${PLUGIN}`;
const SETTINGS = `${ROOT}/settings`;

// The inbox and app sidebar load together with their API client.
const AppLinks = lazy(async () => ({ default: (await import('~/NavGroups.tsx')).AppLinks }));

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
          <Suspense fallback={<NavSkeleton />}>
            <AppLinks>
              <Links items={MODULES} />
            </AppLinks>
          </Suspense>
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

import {
  IconAdjustments,
  IconClock,
  IconCode,
  IconDots,
  IconHelpCircle,
  IconInbox,
  IconMessage2,
  IconMessageCircle,
  IconPalette,
  IconRobot,
  IconTicket,
} from '@tabler/icons-react';
import { IntegrationMenu } from '@/inbox/IntegrationMenu.tsx';
import { type Integration, useIntegration } from '@/inbox/queries.ts';
import { addPluginStyles, Badge, Button } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { PLUGIN } from '~/plugin.ts';
import { ChannelLabel } from '~/shared/ChannelSelect.tsx';
import { AppHeader } from '~/shared/Header.tsx';
import {
  RecordWorkspace,
  WorkspaceHead,
  WorkspaceNav,
  type WorkspaceSection,
} from '~/shared/RecordWorkspace.tsx';
import { MessengerEditor } from './MessengerEditor.tsx';
import {
  MESSENGER_SECTIONS,
  type MessengerSection,
  messengerPath,
  useMessengerSettings,
} from './queries.ts';
import css from './styles.css?inline';

addPluginStyles(`${PLUGIN}:messenger`, css);

const INBOX_PATH = `/${PLUGIN}/inbox`;

/** The sections' names and icons, in the member's language. */
const useSections = (id: string) => {
  const { t } = useTranslation('frontline');
  const to = (section: MessengerSection) => messengerPath(id, section);

  return {
    install: { to: to('install'), label: t('messenger-install', 'Install'), icon: IconCode },
    greeting: { to: to('greeting'), label: t('greeting', 'Greeting'), icon: IconMessage2 },
    appearance: {
      to: to('appearance'),
      label: t('messenger-appearance', 'Appearance'),
      icon: IconPalette,
    },
    availability: {
      to: to('availability'),
      label: t('messenger-availability', 'Availability'),
      icon: IconClock,
    },
    behaviour: {
      to: to('behaviour'),
      label: t('messenger-behaviour', 'Behaviour'),
      icon: IconAdjustments,
    },
    bot: { to: to('bot'), label: t('messenger-bot', 'Bot'), icon: IconRobot },
    faq: { to: to('faq'), label: t('messenger-faq', 'FAQ'), icon: IconHelpCircle },
    tickets: { to: to('tickets'), label: t('messenger-tickets', 'Tickets'), icon: IconTicket },
  } satisfies Record<MessengerSection, WorkspaceSection>;
};

/** Install reads best narrow; the settings need room for the preview beside them. */
const WIDTH = {
  install: 'settings',
  greeting: 'wide',
  appearance: 'wide',
  availability: 'wide',
  behaviour: 'wide',
  bot: 'wide',
  faq: 'wide',
  tickets: 'wide',
} as const;

/** The header's menu, for the channel's admins: archive, move or delete the messenger. */
const MessengerMenu = ({ integration }: { integration: Integration }) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();

  if (!integration.canManage) return null;

  return (
    <IntegrationMenu
      integration={integration}
      trigger={
        <Button
          variant="outline"
          size="icon"
          aria-label={t('messenger-actions', 'Messenger actions')}
        >
          <IconDots />
        </Button>
      }
      onRemoved={() => void navigate(INBOX_PATH)}
    />
  );
};

/**
 * A website messenger on a page of its own: its sections in a column (Install, then the settings
 * from Greeting to Tickets) beside the open one, each settings section with the live preview.
 * The messenger has no timeline of its own, so the page has no Activity.
 */
export const MessengerPage = () => {
  const { t } = useTranslation('frontline');
  const { id = '', section: param } = useParams();
  const section = MESSENGER_SECTIONS.find((one) => one === param) ?? 'install';
  const settings = useMessengerSettings(id);
  const integration = useIntegration(id);
  const sections = useSections(id);
  const name = settings.data?.name ?? integration.data?.name;

  const loaded =
    settings.data && integration.data
      ? { messenger: settings.data, integration: integration.data }
      : undefined;

  return (
    <RecordWorkspace
      header={
        <AppHeader
          icon={IconInbox}
          app={{ label: t('inbox', 'Inbox'), to: INBOX_PATH }}
          levels={[
            { label: name ?? t('messenger', 'Messenger'), to: messengerPath(id) },
            { label: sections[section].label },
          ]}
        >
          {integration.data && <MessengerMenu integration={integration.data} />}
        </AppHeader>
      }
      error={settings.error ?? integration.error}
      retry={() => {
        void settings.refetch();
        void integration.refetch();
      }}
      width={WIDTH[section]}
      nav={
        loaded && (
          <WorkspaceNav
            label={t('messenger', 'Messenger')}
            head={
              <WorkspaceHead
                to={messengerPath(id)}
                mark={<IconMessageCircle />}
                title={loaded.messenger.name}
                badges={
                  <>
                    <Badge variant={loaded.integration.isActive ? 'success' : 'muted'}>
                      {loaded.integration.isActive
                        ? t('active', 'Active')
                        : t('archived', 'Archived')}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      <ChannelLabel id={loaded.integration.channelId} />
                    </span>
                  </>
                }
              />
            }
            sections={MESSENGER_SECTIONS.map((one) => sections[one])}
          />
        )
      }
    >
      {loaded && <MessengerEditor key={id} messenger={loaded.messenger} section={section} />}
    </RecordWorkspace>
  );
};

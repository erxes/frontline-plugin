import { useIntegrationChange } from '@/inbox/queries.ts';
import { useMutation } from '@tanstack/react-query';
import { Form, toast } from 'erxes-ui';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { SaveBar } from '~/shared/Settings.tsx';
import { AppearanceCard } from './AppearanceCard.tsx';
import { AvailabilityCard } from './AvailabilityCard.tsx';
import { BehaviourCard } from './BehaviourCard.tsx';
import { BotCard } from './BotCard.tsx';
import { FaqCard } from './FaqCard.tsx';
import { GreetingCard } from './GreetingCard.tsx';
import { InstallCard } from './InstallCard.tsx';
import { MessengerPreview } from './MessengerPreview.tsx';
import {
  MESSENGER_SECTIONS,
  type MessengerForm,
  type MessengerSection,
  type MessengerSettings,
  messengerPath,
  type SettingsSection,
} from './queries.ts';
import { TicketsCard } from './TicketsCard.tsx';

/** The section each setting is edited in, so a refused Save opens the one to fix. */
const SECTION_OF = {
  welcome: 'greeting',
  away: 'greeting',
  thank: 'greeting',
  greetingTitle: 'greeting',
  greetingMessage: 'greeting',
  supporterIds: 'greeting',
  links: 'greeting',
  color: 'appearance',
  textColor: 'appearance',
  backgroundColor: 'appearance',
  logo: 'appearance',
  launcherLogo: 'appearance',
  heroStyle: 'appearance',
  navigation: 'appearance',
  availability: 'availability',
  isOnline: 'availability',
  onlineHours: 'availability',
  timezone: 'availability',
  showTimezone: 'availability',
  responseRate: 'availability',
  hideWhenOffline: 'availability',
  language: 'behaviour',
  requireAuth: 'behaviour',
  showChat: 'behaviour',
  showLauncher: 'behaviour',
  forceLogoutWhenResolve: 'behaviour',
  knowledgeBaseTopicId: 'behaviour',
  websiteApps: 'behaviour',
  botGreeting: 'bot',
  botMenu: 'bot',
  faq: 'faq',
  ticketPipelineIds: 'tickets',
} as const satisfies Record<keyof MessengerForm, SettingsSection>;

const isSetting = (key: string): key is keyof typeof SECTION_OF => key in SECTION_OF;

const SETTINGS_SECTIONS = MESSENGER_SECTIONS.filter(
  (section): section is SettingsSection => section !== 'install',
);

const Cards = ({ section, channelId }: { section: SettingsSection; channelId: string }) => {
  switch (section) {
    case 'appearance':
      return <AppearanceCard />;
    case 'availability':
      return <AvailabilityCard />;
    case 'behaviour':
      return <BehaviourCard />;
    case 'bot':
      return <BotCard />;
    case 'faq':
      return <FaqCard />;
    case 'tickets':
      return <TicketsCard channelId={channelId} />;
    default:
      return <GreetingCard />;
  }
};

/**
 * The messenger's settings in one form across the page's sections, with one Save and the live
 * preview beside the open one; Install shows the code instead. Every settings section stays
 * mounted, the closed ones hidden, so a change waits in its section while the member opens
 * another, leaving keeps asking first, and Save checks them all, opening the first section with a
 * field to fix. Members who can't manage the messenger's channel read them.
 */
export const MessengerEditor = ({
  messenger,
  section,
}: {
  messenger: MessengerSettings;
  section: MessengerSection;
}) => {
  const { t } = useTranslation('frontline');
  const navigate = useNavigate();
  const change = useIntegrationChange();
  const form = useForm({ defaultValues: messenger.config });
  const install = section === 'install';

  const update = useMutation(
    orpc.integrations.update.mutationOptions({
      ...change,
      onSuccess: () => {
        form.reset(form.getValues());
        change.onSuccess();
        toast({ title: t('messenger-saved', 'Messenger saved') });
      },
    }),
  );

  const save = form.handleSubmit(
    (config) => update.mutate({ id: messenger.id, config }),
    (errors) => {
      const wrong = new Set<MessengerSection>(
        Object.keys(errors)
          .filter(isSetting)
          .map((key) => SECTION_OF[key]),
      );

      const first = SETTINGS_SECTIONS.find((one) => wrong.has(one));

      if (first && !wrong.has(section)) void navigate(messengerPath(messenger.id, first));
    },
  );

  return (
    <>
      {install && <InstallCard messenger={messenger} />}
      <Form {...form}>
        <form
          onSubmit={(event) => void save(event)}
          className={install ? 'hidden' : 'flex flex-col gap-6 xl:flex-row'}
        >
          {/* Beside the page's column of sections, the preview gives up width before the cards. */}
          <div className="flex min-w-0 flex-1 flex-col gap-4 xl:min-w-80">
            <fieldset disabled={!messenger.canManage} className="contents">
              {SETTINGS_SECTIONS.map((one) => (
                <div key={one} hidden={one !== section}>
                  <Cards section={one} channelId={messenger.channelId} />
                </div>
              ))}
            </fieldset>
            {messenger.canManage && (
              <SaveBar
                dirty={form.formState.isDirty}
                saving={update.isPending}
                onDiscard={() => form.reset()}
                within={messengerPath(messenger.id)}
              />
            )}
          </div>
          {/* Drawn only while shown: the widget lays itself out for the frame's size. */}
          {!install && <MessengerPreview messenger={messenger} />}
        </form>
      </Form>
    </>
  );
};

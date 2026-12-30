import { IconDots, IconHandClick, IconRefresh, IconTrash } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import {
  Button,
  PanelField,
  PanelSection,
  Skeleton,
  Spinner,
  TextField,
  type TRecordSlotProps,
  RecordLink,
  RecordNextStep,
} from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useCan } from '~/shared/permissions.ts';
import { ReadOnly, PanelError, TitleField, PanelNote } from '~/shared/Panel.tsx';
import { orpc } from '~/orpc.ts';
import { ActionsMenu } from '~/shared/Records.tsx';
import { useIntegrationChange } from '@/inbox/queries.ts';
import { AddRow, ItemRow, StatusBadge } from './parts.tsx';
import { type Bot, useBot, useRemoveBot, useUpdateBot } from './useIntegrations.ts';
import { ACCOUNT_TYPE } from '~/plugin.ts';
import { KindIcon } from '~/shared/kinds.tsx';

/** Saves the bot's profile at Meta once more. */
const useSyncBot = () =>
  useMutation(orpc.integrations.meta.bots.sync.mutationOptions(useIntegrationChange()));

/** The bot's name, renamed in place and saved at Meta. */
export const BotTitle = ({ contentId }: TRecordSlotProps) => {
  const bot = useBot(contentId);

  if (bot.isPending) return <Skeleton className="h-5 w-40" />;

  if (bot.isError) return bot.error.message;

  return <BotName bot={bot.data} />;
};

const BotName = ({ bot }: { bot: Bot }) => {
  const { save } = useUpdateBot(bot);

  return (
    <TitleField
      scope={`frontline-meta-bot.${bot.id}.name`}
      value={bot.name}
      canEdit={useCan()('integrationManage')}
      onSave={(name) => save({ name })}
    />
  );
};

/** Under the name: whether Meta took its profile, and the page it runs on. */
export const BotSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { data: bot } = useBot(contentId);

  if (!bot) return null;

  return (
    <>
      <StatusBadge status={bot.status} />
      <RecordLink look="chip" record={{ contentType: ACCOUNT_TYPE, contentId: bot.accountId }}>
        <KindIcon kind={bot.provider} />
        <span className="truncate">{bot.accountName}</span>
      </RecordLink>
    </>
  );
};

/** Why Meta refused the bot's profile, and sending it again. */
export const BotSummary = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { data: bot } = useBot(contentId);
  const canManage = useCan()('integrationManage');
  const sync = useSyncBot();

  if (!bot?.error) return null;

  return (
    <RecordNextStep tone="warning" text={bot.error}>
      {canManage && (
        <Button size="lg" disabled={sync.isPending} onClick={() => sync.mutate({ id: bot.id })}>
          {t('sync-again', 'Save at Meta again')}
        </Button>
      )}
    </RecordNextStep>
  );
};

/** The header's menu: save the profile at Meta again, or remove the bot. */
export const BotActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const bot = useBot(contentId);

  const sync = useSyncBot();
  const remove = useRemoveBot();

  if (!useCan()('integrationManage') || !bot.data) return null;

  const { data } = bot;

  return (
    <ActionsMenu
      trigger={
        <Button variant="ghost" size="icon" aria-label={t('bot-menu', 'Bot actions')}>
          <IconDots />
        </Button>
      }
      actions={[
        {
          value: 'sync',
          icon: <IconRefresh />,
          label: t('sync-again', 'Save at Meta again'),
          onSelect: () => sync.mutate({ id: data.id }),
        },
        {
          value: 'remove',
          icon: <IconTrash />,
          label: t('remove', 'Remove'),
          onSelect: () => void remove(data),
        },
      ]}
    />
  );
};

/**
 * The persistent menu: buttons that come back to the inbox as the customer's message, and
 * links. Messenger shows Get Started first.
 */
const MenuSection = ({ bot }: { bot: Bot }) => {
  const { t } = useTranslation('frontline');
  const { save } = useUpdateBot(bot);

  return (
    <PanelSection title={t('persistent-menu', 'Persistent menu')}>
      <PanelNote>
        {t('menu-taps-hint', 'A tapped button reaches the inbox as the customer’s message')}
      </PanelNote>
      <ul aria-label={t('persistent-menu', 'Persistent menu')}>
        {bot.persistentMenu.map((item) => (
          <ItemRow
            key={item.id}
            label={item.title}
            hint={item.type === 'link' ? item.url : undefined}
            onRemove={() =>
              save({ persistentMenu: bot.persistentMenu.filter((each) => each.id !== item.id) })
            }
          />
        ))}
      </ul>
      <AddRow
        fields={[
          {
            name: 'title',
            label: t('menu-item-title', 'Button text'),
            maxLength: 30,
            required: true,
          },
          { name: 'url', label: t('menu-item-link', 'Link (optional)'), type: 'url' },
        ]}
        onAdd={({ title = '', url }) =>
          save({
            persistentMenu: [
              ...bot.persistentMenu,
              url
                ? { id: crypto.randomUUID(), type: 'link', title, url }
                : { id: crypto.randomUUID(), type: 'postback', title },
            ],
          })
        }
      />
    </PanelSection>
  );
};

/** Up to four questions offered before a customer's first message. */
const IceBreakersSection = ({ bot }: { bot: Bot }) => {
  const { t } = useTranslation('frontline');
  const { save } = useUpdateBot(bot);

  return (
    <PanelSection title={t('ice-breakers', 'Ice breakers')}>
      <ul aria-label={t('ice-breakers', 'Ice breakers')}>
        {bot.iceBreakers.map((item) => (
          <ItemRow
            key={item.id}
            label={item.question}
            onRemove={() =>
              save({ iceBreakers: bot.iceBreakers.filter((each) => each.id !== item.id) })
            }
          />
        ))}
      </ul>
      {bot.iceBreakers.length < 4 && (
        <AddRow
          fields={[
            { name: 'question', label: t('question', 'Question'), maxLength: 80, required: true },
          ]}
          onAdd={({ question = '' }) =>
            save({ iceBreakers: [...bot.iceBreakers, { id: crypto.randomUUID(), question }] })
          }
        />
      )}
    </PanelSection>
  );
};

/** What a customer reads before their first message on Messenger. */
const GetStarted = ({ bot }: { bot: Bot }) => {
  const { t } = useTranslation('frontline');
  const { save } = useUpdateBot(bot);

  if (bot.provider !== 'facebook') return null;

  return (
    <PanelSection title={t('general', 'General')}>
      <PanelField
        icon={IconHandClick}
        label={t('get-started-label', 'Get Started label')}
        empty={!bot.getStartedText}
      >
        <TextField
          scope={`frontline-meta-bot.${bot.id}.getStartedText`}
          value={bot.getStartedText ?? ''}
          placeholder={t('get-started', 'Get started')}
          onSave={(text) => save({ getStartedText: text.trim() || null })}
        />
      </PanelField>
    </PanelSection>
  );
};

/** The Detail tab: the bot's persistent menu, its ice breakers and its Get Started label. */
export const BotDetail = ({ contentId }: TRecordSlotProps) => {
  const bot = useBot(contentId);

  const canManage = useCan()('integrationManage');

  if (bot.isPending) return <Spinner area="lg" />;

  if (bot.isError) {
    return <PanelError>{bot.error.message}</PanelError>;
  }

  return (
    <ReadOnly key={bot.data.id} when={!canManage}>
      <MenuSection bot={bot.data} />
      <IceBreakersSection bot={bot.data} />
      <GetStarted bot={bot.data} />
    </ReadOnly>
  );
};

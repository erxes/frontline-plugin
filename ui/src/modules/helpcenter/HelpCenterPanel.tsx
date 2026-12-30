import {
  IconAlignLeft,
  IconBook,
  IconBrush,
  IconDots,
  IconExternalLink,
  IconKey,
  IconLanguage,
  IconTag,
  IconTrash,
} from '@tabler/icons-react';
import {
  Button,
  CopyText,
  PanelField,
  PanelSection,
  Skeleton,
  TextField,
  type TRecordSlotProps,
} from 'erxes-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LANGUAGE_CODES, useLanguageName } from '@/knowledgebase/useKnowledgeBase.ts';
import { InstallCode, scriptTag } from '~/shared/InstallCode.tsx';
import {
  InfoRow,
  PageLink,
  PanelSkeleton,
  ReadOnly,
  PanelError,
  TitleField,
} from '~/shared/Panel.tsx';
import { PickerField } from '~/shared/Pickers.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import {
  type HelpCenter,
  helpCenterPath,
  useCanManageHelpCenters,
  useDeleteHelpCenters,
  useEditHelpCenter,
  useHelpCenter,
  useTopicOptions,
  useSiteLanguage,
} from './queries.ts';
import { FormsRow, MessengerRow } from './SiteOffers.tsx';
import { TopicLink } from '@/knowledgebase/CategoryTree.tsx';

/** A slot's help center: a spinner while it loads, the refusal when the API gives one. */
const WithHelpCenter = ({
  id,
  children,
}: {
  id: string;
  children: (center: HelpCenter) => ReactNode;
}) => {
  const center = useHelpCenter(id);

  if (center.isPending) return <PanelSkeleton />;

  if (center.isError) {
    return <PanelError>{center.error.message}</PanelError>;
  }

  return children(center.data);
};

/** The help center's title, renamed in place by its managers. */
export const HelpCenterTitle = ({ contentId }: TRecordSlotProps) => {
  const center = useHelpCenter(contentId);
  const edit = useEditHelpCenter(contentId);
  const canManage = useCanManageHelpCenters();

  if (center.isPending) return <Skeleton className="h-5 w-40" />;

  if (center.isError) return center.error.message;

  return (
    <TitleField
      scope={`frontline-help-center.${contentId}.title`}
      value={center.data.title}
      canEdit={canManage}
      onSave={(title) => edit({ title })}
    />
  );
};

/** Under the title: the topic it shows, and the site itself. */
export const HelpCenterSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { data: center } = useHelpCenter(contentId);

  if (!center) return null;

  return (
    <>
      {center.kbTopicId && <TopicLink id={center.kbTopicId} />}
      <a
        href={center.siteUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-w-0 items-center gap-1 underline underline-offset-2"
      >
        <span className="truncate">{t('hc-open-site', 'Open the site')}</span>
        <IconExternalLink className="size-4 shrink-0" />
      </a>
    </>
  );
};

/** The header's menu, for help center managers: delete it. */
export const HelpCenterActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { deleteCenters } = useDeleteHelpCenters();

  if (!useCanManageHelpCenters()) return null;

  return (
    <ActionsMenu
      trigger={
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('help-center-menu', 'Help center actions')}
        >
          <IconDots />
        </Button>
      }
      actions={[
        {
          value: 'delete',
          icon: <IconTrash />,
          label: t('delete', 'Delete'),
          onSelect: () => void deleteCenters([contentId]),
        },
      ]}
    />
  );
};

/** A text field saved as it changes; an empty one clears it. */
const Text = ({
  scope,
  label,
  icon,
  value,
  onSave,
}: {
  scope: string;
  label: string;
  icon: typeof IconTag;
  value: string | null | undefined;
  onSave: (value: string | null) => void;
}) => (
  <PanelField icon={icon} label={label} empty={!value}>
    <TextField
      scope={scope}
      value={value ?? ''}
      placeholder={label}
      onSave={(text) => {
        const next = text.trim();

        if (next !== (value ?? '')) onSave(next || null);
      }}
    />
  </PanelField>
);

/** The language the site prints its own words and dates in. */
const Language = ({ center }: { center: HelpCenter }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditHelpCenter(center.id);
  const language = useLanguageName();
  const siteLanguage = useSiteLanguage();

  return (
    <PanelField icon={IconLanguage} label={t('language', 'Language')} cell={false}>
      <PickerField
        label={t('language', 'Language')}
        placeholder={t('none', 'None')}
        display={<span className="truncate">{siteLanguage(center.languageCode)}</span>}
        options={LANGUAGE_CODES.map((code) => ({ value: code, label: language(code) }))}
        value={center.languageCode ? [center.languageCode] : []}
        onValueChange={([languageCode]) => edit({ languageCode: languageCode ?? null })}
        noneLabel={siteLanguage(null)}
      />
    </PanelField>
  );
};

/** What the help center is and which topic it shows. */
const Content = ({ center }: { center: HelpCenter }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditHelpCenter(center.id);
  const topics = useTopicOptions();
  const scope = `frontline-help-center.${center.id}`;

  return (
    <PanelSection title={t('general', 'General')}>
      <Text
        scope={`${scope}.description`}
        label={t('description', 'Description')}
        icon={IconAlignLeft}
        value={center.description}
        onSave={(description) => edit({ description })}
      />
      <PanelField icon={IconBook} label={t('kb-topic', 'Knowledge base topic')} cell={false}>
        <PickerField
          label={t('kb-topic', 'Knowledge base topic')}
          placeholder={t('none', 'None')}
          display={
            <span className="truncate">
              {topics.find((topic) => topic.value === center.kbTopicId)?.label}
            </span>
          }
          options={topics}
          value={center.kbTopicId ? [center.kbTopicId] : []}
          onValueChange={([kbTopicId]) => edit({ kbTopicId: kbTopicId ?? null })}
          noneLabel={t('none', 'None')}
        />
      </PanelField>
      <Text
        scope={`${scope}.kbLabel`}
        label={t('kb-label', 'Knowledge base label')}
        icon={IconTag}
        value={center.kbLabel}
        onSave={(kbLabel) => edit({ kbLabel })}
      />
      <Language center={center} />
    </PanelSection>
  );
};

/** What its site looks like and offers, and what a page of yours embeds it with. */
const Site = ({ center }: { center: HelpCenter }) => {
  const { t } = useTranslation('frontline');

  return (
    <PanelSection title={t('hc-site', 'Site')}>
      <PanelField icon={IconBrush} label={t('appearance', 'Appearance')} cell={false}>
        <PageLink
          to={helpCenterPath(center.id, 'appearance')}
          label={t('edit-appearance', 'Edit appearance')}
        />
      </PanelField>
      <FormsRow center={center} />
      <MessengerRow center={center} />
      <InfoRow icon={IconKey} label={t('public-key', 'Public key')}>
        <CopyText value={center.publicKey}>{center.publicKey}</CopyText>
      </InfoRow>
      <InstallCode
        code={scriptTag(center.scriptUrl)}
        label={t('kb-install-code', 'Knowledge base install code')}
      />
    </PanelSection>
  );
};

/** The Detail tab: what the help center shows and its site, saved as they change. */
export const HelpCenterDetail = ({ contentId }: TRecordSlotProps) => {
  const canManage = useCanManageHelpCenters();

  return (
    <WithHelpCenter id={contentId}>
      {(center) => (
        <ReadOnly when={!canManage}>
          <Content center={center} />
          <Site center={center} />
        </ReadOnly>
      )}
    </WithHelpCenter>
  );
};

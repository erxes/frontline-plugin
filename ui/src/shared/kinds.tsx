import {
  type IconType,
  SiDiscord,
  SiFacebook,
  SiInstagram,
  SiMessenger,
  SiTelegram,
  SiWhatsapp,
} from '@icons-pack/react-simple-icons';
import {
  type Icon,
  IconBrandDiscord,
  IconBrandFacebook,
  IconBrandInstagram,
  IconBrandMessenger,
  IconBrandTelegram,
  IconBrandWhatsapp,
  IconForms,
  IconHistory,
  IconMail,
  IconMessageCircle,
  IconPhone,
  IconPlug,
} from '@tabler/icons-react';
import { type BadgeProps, badgeVariants, cn } from 'erxes-ui';
import { useTranslation } from 'react-i18next';

/** What each integration kind reads as; a kind the UI doesn't know shows its name. */
export const useKindNames = (): Record<string, string> => {
  const { t } = useTranslation('frontline');

  return {
    messenger: t('kind-messenger', 'Messenger'),
    facebook: t('kind-facebook', 'Facebook Messenger'),
    'facebook-post': t('kind-facebook-post', 'Facebook Post'),
    instagram: t('kind-instagram', 'Instagram'),
    whatsapp: t('kind-whatsapp', 'WhatsApp Business'),
    telegram: t('kind-telegram', 'Telegram'),
    discord: t('kind-discord', 'Discord'),
    mail: t('kind-mail', 'Email'),
    call: t('kind-call', 'Phone'),
    callpro: t('kind-callpro', 'CallPro'),
    imported: t('kind-imported', 'Imported history'),
    form: t('kind-form', 'Form'),
  };
};

/**
 * Each kind's outline icon, for a panel row's label beside the other rows' outlines, and how it
 * shows where a conversation came from at a glance: a provider's own mark in its brand colour, as
 * the old inbox drew them, or the outline in a theme tint for frontline's own kinds.
 */
type KindLook = { icon: Icon; variant: keyof typeof tints; mark?: IconType; color?: string };

const KIND_ICONS: Record<string, KindLook> = {
  messenger: { icon: IconMessageCircle, variant: 'default' },
  facebook: { icon: IconBrandMessenger, mark: SiMessenger, variant: 'info' },
  'facebook-post': { icon: IconBrandFacebook, mark: SiFacebook, variant: 'warning' },
  instagram: { icon: IconBrandInstagram, mark: SiInstagram, variant: 'destructive' },
  whatsapp: { icon: IconBrandWhatsapp, mark: SiWhatsapp, variant: 'success' },
  telegram: { icon: IconBrandTelegram, mark: SiTelegram, color: '#0088CC', variant: 'info' },
  discord: { icon: IconBrandDiscord, mark: SiDiscord, variant: 'default' },
  mail: { icon: IconMail, variant: 'warning' },
  call: { icon: IconPhone, variant: 'success' },
  callpro: { icon: IconPhone, variant: 'success' },
  imported: { icon: IconHistory, variant: 'muted' },
  form: { icon: IconForms, variant: 'info' },
};

const UNKNOWN: KindLook = { icon: IconPlug, variant: 'muted' };

const tints = {
  default: 'bg-primary/10 text-primary-text',
  info: 'bg-info/10 text-info-text',
  warning: 'bg-warning/10 text-warning-text',
  destructive: 'bg-destructive/10 text-destructive-text',
  success: 'bg-success/10 text-success-text',
  muted: 'bg-muted text-muted-foreground',
} satisfies Partial<Record<NonNullable<BadgeProps['variant']>, string>>;

/**
 * Whether a kind's conversations take internal notes only, as the API's adapter says
 * (`notesOnly` in `api/src/modules/inbox/adapters.ts`): a phone call or a form submission has no
 * thread to answer in, and imported history no customer at the other end.
 */
export const takesNotesOnly = (kind: string) =>
  ['call', 'callpro', 'imported', 'form'].includes(kind);

/**
 * Whether the customer waits at the other end for the answer, as in a chat; mail, calls, forms
 * and imported history don't.
 */
export const isChat = (kind: string) =>
  !['mail', 'call', 'callpro', 'imported', 'form'].includes(kind);

/**
 * An integration kind and the inbox kinds its conversations split into, as the API's
 * `THREAD_KINDS` (`api/src/modules/integrations/threads.ts`) says: a Facebook page's comment
 * threads are `facebook-post`.
 */
export const inboxKindsOf = (kind: string) =>
  kind === 'facebook' ? [kind, 'facebook-post'] : [kind];

/** The outline icon of an integration kind, for a panel row's label; a plug for one the UI doesn't know. */
export const kindIconOf = (kind: string) => (KIND_ICONS[kind] ?? UNKNOWN).icon;

/** The mark of the inbox kind a conversation came through, such as `facebook-post`. */
export const KindIcon = ({ kind, className }: { kind: string; className?: string }) => {
  const look = KIND_ICONS[kind] ?? UNKNOWN;

  // An empty title, so the mark adds no tooltip of its own over the label beside it.
  if (look.mark)
    return <look.mark color={look.color ?? 'default'} title="" className={className} aria-hidden />;

  return <look.icon className={cn(sourceTint(kind), 'bg-transparent', className)} aria-hidden />;
};

/** Source names in the inbox distinguish a public comment from a private chat. */
export const useSourceName = (kind: string) => {
  const { t } = useTranslation('frontline');
  const names = useKindNames();

  if (kind === 'facebook-post') return t('facebook-comment', 'Facebook comment');

  if (kind === 'facebook') return t('facebook-dm', 'Facebook DM');

  if (kind === 'messenger') return t('web-chat', 'Web chat');

  return names[kind] ?? kind;
};

export const sourceTint = (kind: string) => tints[(KIND_ICONS[kind] ?? UNKNOWN).variant];

export const SourceMark = ({ kind, label }: { kind: string; label?: string }) => {
  const look = KIND_ICONS[kind] ?? UNKNOWN;
  const Mark = look.mark ?? look.icon;

  return (
    <span
      className={cn(
        label
          ? badgeVariants({ variant: look.variant })
          : cn('grid size-5 place-items-center rounded-md', sourceTint(kind)),
        'shrink-0',
      )}
    >
      <Mark aria-hidden title="" className="size-3.5" />
      {label}
    </span>
  );
};

import { IconAd2, IconExternalLink } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { cn, PanelSection, Skeleton, useFormat } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import type { Conversation, Message } from './queries.ts';

type Ad = Awaited<ReturnType<typeof orpc.conversations.ads.call>>[number];

/** The ad's picture, or its icon at the same size while there is none, so nothing moves. */
const AdPicture = ({ pictureUrl }: Pick<Ad, 'pictureUrl'>) => {
  const [failed, setFailed] = useState<string | null>(null);

  if (!pictureUrl || failed === pictureUrl)
    return (
      <span className="grid size-14 shrink-0 place-items-center rounded-sm bg-muted text-muted-foreground">
        <IconAd2 className="size-5" aria-hidden />
      </span>
    );

  return (
    <img
      src={pictureUrl}
      alt=""
      onError={() => setFailed(pictureUrl)}
      className="size-14 shrink-0 rounded-sm bg-muted object-cover"
    />
  );
};

/**
 * An ad as a link preview shows a page: its picture, then `label`, its title and its text, cut to
 * two lines each unless `full`. It opens the ad when Meta gave its address. An ad Meta sent
 * without a title goes by its id, which Ads Manager finds.
 */
const AdCard = ({
  ad: { adId, title, body, url, pictureUrl },
  label,
  full = false,
}: {
  ad: Pick<Ad, 'adId' | 'title' | 'body' | 'url' | 'pictureUrl'>;
  label: string;
  full?: boolean;
}) => {
  const { t } = useTranslation('frontline');
  const name = title ?? (body || !adId ? null : t('ad-by-id', 'Ad {{id}}', { id: adId }));

  const card = (
    <>
      <AdPicture pictureUrl={pictureUrl} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 self-center wrap-anywhere">
        <span className="text-muted-foreground">{label}</span>
        {name && <span className={cn('font-medium', !full && 'line-clamp-2')}>{name}</span>}
        {body && (
          <span
            className={cn(
              title && 'text-muted-foreground',
              full ? 'whitespace-pre-line' : 'line-clamp-2',
            )}
          >
            {body}
          </span>
        )}
      </span>
      {url && <IconExternalLink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
    </>
  );

  const className =
    'flex max-w-sm gap-3 rounded-lg border bg-background p-2 text-xs leading-normal';

  if (!url) return <div className={className}>{card}</div>;

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      title={t('open-ad', 'Open the ad')}
      className={cn(className, 'hover:bg-accent')}
    >
      {card}
    </a>
  );
};

/** The ad a customer's message came from, over the message; nothing over any other. */
export const MessageAd = ({ message }: { message: Message }) => {
  const { t } = useTranslation('frontline');

  if (!message.adOpenedAt) return null;

  return (
    <AdCard
      label={t('from-an-ad', 'From an ad')}
      ad={{
        adId: message.adId,
        title: message.adTitle,
        body: message.adBody,
        url: message.adUrl,
        pictureUrl: message.adPictureUrl,
      }}
    />
  );
};

/** The ads that brought the customer, the first one first, whole, each with when it was opened. */
export const ConversationAdsSection = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  const ads = useQuery({
    ...orpc.conversations.ads.queryOptions({ input: { conversationId: conversation.id } }),
    enabled: conversation.fromAd,
  });

  if (!conversation.fromAd) return null;

  return (
    <PanelSection title={t('ads', 'Ads')} icon={IconAd2}>
      {ads.isPending && <Skeleton radius="lg" className="h-18.5 max-w-sm" />}
      {ads.error && <p className="px-2 text-xs text-destructive-text">{ads.error.message}</p>}
      {ads.data && (
        <ul className="flex flex-col gap-2">
          {ads.data.map((ad) => (
            <li key={ad.id}>
              <AdCard full ad={ad} label={format.dateTime(ad.openedAt)} />
            </li>
          ))}
        </ul>
      )}
    </PanelSection>
  );
};

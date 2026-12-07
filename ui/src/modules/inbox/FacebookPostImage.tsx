import { IconArrowsMaximize } from '@tabler/icons-react';
import { Button, cn, Dialog, Skeleton } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/** A post's picture with a placeholder while it loads, and a button that opens it full size. */
export const FacebookPostImage = ({ imageUrl }: { imageUrl: string }) => {
  const { t } = useTranslation('frontline');
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  // The post's text still stands without its picture.
  if (failed) return null;

  return (
    <Dialog>
      <div className="relative m-3">
        {!loaded && <Skeleton radius="lg" className="absolute inset-0 h-37.5" aria-hidden />}
        <img
          src={imageUrl}
          alt={t('facebook-post-image', 'Facebook post image')}
          loading="eager"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={cn('h-37.5 w-full rounded-lg object-cover', !loaded && 'opacity-0')}
        />
        {loaded && (
          <Dialog.Trigger
            render={
              <Button
                type="button"
                variant="overlay"
                size="icon"
                className="absolute right-2 bottom-2 size-8"
                aria-label={t('view-larger-facebook-post', 'View larger Facebook post image')}
              />
            }
          >
            <IconArrowsMaximize aria-hidden />
          </Dialog.Trigger>
        )}
      </div>
      <Dialog.Content className="max-w-6xl">
        <div className="flex max-h-svh min-w-0 flex-col gap-3">
          <Dialog.Title>{t('facebook-post-image', 'Facebook post image')}</Dialog.Title>
          <img
            src={imageUrl}
            alt={t('facebook-post-image', 'Facebook post image')}
            className="min-h-0 self-center rounded-md object-contain"
          />
        </div>
      </Dialog.Content>
    </Dialog>
  );
};

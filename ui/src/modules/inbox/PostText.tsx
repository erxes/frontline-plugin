import { cn } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/** The post's text, two lines until the member asks for the rest, as on Facebook. */
export const PostText = ({ content, className }: { content: string; className: string }) => {
  const { t } = useTranslation('frontline');
  const [open, setOpen] = useState(false);
  const [clamped, setClamped] = useState(false);

  /** Whether two lines hide part of the text, measured as the clamped paragraph mounts. */
  const measure = (node: HTMLParagraphElement | null) => {
    if (node && !open) setClamped(node.scrollHeight > node.clientHeight);
  };

  return (
    <div className={className}>
      <p
        ref={measure}
        className={cn(
          'break-words whitespace-pre-wrap text-foreground',
          open ? 'max-h-60 overflow-y-auto' : 'line-clamp-2',
        )}
      >
        {content}
      </p>
      {(clamped || open) && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="font-semibold text-muted-foreground hover:underline"
        >
          {open ? t('see-less', 'See less') : t('see-more', 'See more')}
        </button>
      )}
    </div>
  );
};

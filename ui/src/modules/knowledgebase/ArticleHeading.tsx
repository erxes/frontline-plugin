import { Input } from 'erxes-ui';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';

/** Show the entire heading until the writer clicks it or tabs into the title field. */
export const ArticleHeading = (props: ComponentProps<typeof Input>) => {
  const { t } = useTranslation('frontline');
  const label = t('title', 'Title');

  return (
    <div className="relative min-h-11">
      <Input
        {...props}
        aria-label={label}
        placeholder={label}
        variant="flush"
        text="title"
        maxLength={200}
        className="peer absolute inset-0 h-full opacity-0 focus:opacity-100"
      />
      <h1 className="pointer-events-none px-3 py-2 text-2xl font-semibold wrap-anywhere peer-focus:invisible">
        {props.value || <span className="text-muted-foreground">{label}</span>}
      </h1>
    </div>
  );
};

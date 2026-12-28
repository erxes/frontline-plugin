import { IconArrowBackUp, IconArrowForwardUp } from '@tabler/icons-react';
import { useFormat } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import type { Message } from './queries.ts';

/** The message a reply answers, over the reply; a click goes to it in the thread. */
export type QuoteLink = { text: string; onJump: () => void };

export const QuoteButton = ({ quote }: { quote: QuoteLink }) => {
  const { t } = useTranslation('frontline');

  return (
    <button
      type="button"
      className="flex max-w-full items-center gap-1 rounded-md border-l-2 border-primary bg-muted px-2 py-1 text-left text-xs text-muted-foreground hover:text-foreground"
      aria-label={t('go-to-quoted', 'Go to the message it answers: {{text}}', { text: quote.text })}
      onClick={quote.onJump}
    >
      <IconArrowBackUp className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{quote.text}</span>
    </button>
  );
};

/** Over a message the customer forwarded: that they did, and when it was first written. */
export const ForwardedMark = ({ blocks }: { blocks: Message['blocks'] }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const forwarded = blocks.find((block) => block.kind === 'forwarded');

  if (!forwarded) return null;

  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <IconArrowForwardUp className="size-3 shrink-0" aria-hidden />
      {t('forwarded', 'Forwarded')}
      <span aria-hidden>·</span>
      <time dateTime={forwarded.sentAt}>{format.dateTime(new Date(forwarded.sentAt))}</time>
    </span>
  );
};

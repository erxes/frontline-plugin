import { IconCreditCard, IconExternalLink, IconForms, IconPhone } from '@tabler/icons-react';
import { buttonVariants, cn } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useAnswerText } from '@/forms/answers.ts';
import type { Message } from './queries.ts';

type Block = Message['blocks'][number];

type Button = Extract<Block, { kind: 'buttons' }>['buttons'][number];

/**
 * A button as the customer saw it: a link or a number opens, a reply button shows the text
 * that came back when tapped.
 */
const ButtonView = ({ button }: { button: Button }) => {
  const style = buttonVariants({ size: 'sm', variant: 'outline' });

  switch (button.type) {
    case 'link':
      return (
        <a href={button.url} target="_blank" rel="noreferrer" className={style}>
          <IconExternalLink />
          {button.title}
        </a>
      );
    case 'call':
      return (
        <a href={`tel:${button.phone}`} className={style}>
          <IconPhone />
          {button.title}
        </a>
      );
    case 'reply':
      return (
        <span className={style} title={button.payload}>
          {button.title}
        </span>
      );
  }
};

const Buttons = ({ buttons }: { buttons: Button[] }) => (
  <div className="flex flex-wrap justify-end gap-1">
    {buttons.map((button) => (
      <ButtonView key={`${button.type}:${button.title}`} button={button} />
    ))}
  </div>
);

type Card = Extract<Block, { kind: 'card' }>;

/** A card as Messenger shows it: its picture, its title opening its link, its text and buttons. */
const CardView = ({ card }: { card: Card }) => (
  <div className="flex w-64 flex-col overflow-hidden rounded-lg border bg-background text-sm">
    {card.imageUrl && (
      <img
        src={card.imageUrl}
        alt={card.title}
        loading="lazy"
        className="h-36 w-full object-cover"
      />
    )}
    <div className="flex flex-col gap-2 p-3 wrap-anywhere">
      {card.url ? (
        <a href={card.url} target="_blank" rel="noreferrer" className="font-medium underline">
          {card.title}
        </a>
      ) : (
        <span className="font-medium">{card.title}</span>
      )}
      {card.text && <span className="whitespace-pre-line text-muted-foreground">{card.text}</span>}
      {card.buttons.length > 0 && <Buttons buttons={card.buttons} />}
    </div>
  </div>
);

type FormAnswers = Extract<Block, { kind: 'form' }>;

/** A form submission as the old inbox showed it: the form's title, then each question and answer. */
const FormCard = ({ form }: { form: FormAnswers }) => {
  const answerText = useAnswerText();

  return (
    <section
      aria-label={form.title}
      className="flex w-full flex-col overflow-hidden rounded-lg border bg-background text-sm"
    >
      <h3 className="flex items-center gap-2 border-b px-4 py-3 font-medium text-primary-text">
        <IconForms aria-hidden className="size-4 shrink-0" />
        {form.title}
      </h3>
      <dl className="flex flex-col gap-3 p-4">
        {form.answers.map((answer) => (
          <div key={JSON.stringify(answer)} className="flex flex-col gap-1">
            <dt className="text-xs font-medium text-muted-foreground uppercase">{answer.label}</dt>
            <dd className="rounded-md border bg-muted px-3 py-2 break-words whitespace-pre-line">
              {answerText(answer.value)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
};

type Reply = Extract<Block, { kind: 'quick_replies' }>['replies'][number];

/** The choices shown above the customer's keyboard; the payload shows on hover. */
const QuickReplies = ({ replies }: { replies: Reply[] }) => (
  <div className="flex flex-wrap justify-end gap-1">
    {replies.map((reply) => (
      <span
        key={reply.payload}
        title={reply.payload}
        className="rounded-full border px-3 py-1 text-xs"
      >
        {reply.title}
      </span>
    ))}
  </div>
);

const BlockView = ({ block }: { block: Block }) => {
  const { t } = useTranslation('frontline');

  switch (block.kind) {
    case 'image':
      return (
        <img
          src={block.url}
          alt={block.alt ?? ''}
          loading="lazy"
          className="max-h-56 max-w-72 rounded-lg border object-cover"
        />
      );
    case 'product':
      return (
        <div className="flex w-64 flex-col overflow-hidden rounded-lg border bg-background text-sm">
          {block.imageUrl && (
            <img
              src={block.imageUrl}
              alt={block.title}
              loading="lazy"
              className="h-36 w-full object-cover"
            />
          )}
          <div className="flex flex-col gap-1 p-3">
            <span className="font-medium">{block.title}</span>
            {block.price && <span>{block.price}</span>}
            {block.text && <span className="text-muted-foreground">{block.text}</span>}
            {block.url && (
              <a
                href={block.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-primary-text underline"
              >
                <IconExternalLink aria-hidden className="size-4" />
                {t('view-product', 'View product')}
              </a>
            )}
          </div>
        </div>
      );
    case 'link':
      return (
        <a
          href={block.url}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ size: 'sm', variant: 'outline' })}
        >
          <IconExternalLink />
          {block.title}
        </a>
      );
    case 'payment':
      return (
        <a
          href={block.url}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ size: 'sm' })}
        >
          <IconCreditCard />
          {block.amount ? `${block.title} · ${block.amount}` : block.title}
        </a>
      );
    case 'card':
      return <CardView card={block} />;
    case 'buttons':
      return <Buttons buttons={block.buttons} />;
    case 'quick_replies':
      return <QuickReplies replies={block.replies} />;
    case 'form':
      return <FormCard form={block} />;
    // The mark above the message's text (`ForwardedMark`).
    case 'forwarded':
      return null;
  }
};

/**
 * What a core agent or an automation showed below the text, as the customer's messenger shows
 * it: pictures, products, links, cards, buttons and quick replies; and the answers of a form the
 * customer sent, or the cards in a message they forwarded, on the customer's side.
 */
export const AgentBlocks = ({
  blocks,
  received = false,
}: {
  blocks: Block[];
  received?: boolean;
}) =>
  blocks.length > 0 && (
    <ul className={cn('flex flex-col gap-2', received ? 'items-start' : 'items-end')}>
      {blocks.map((block) => (
        // Core sends each block once, so its content is its key.
        <li
          key={JSON.stringify(block)}
          className={cn('flex max-w-full', block.kind === 'form' && 'w-full')}
        >
          <BlockView block={block} />
        </li>
      ))}
    </ul>
  );

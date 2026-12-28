import { IconMoodSmile } from '@tabler/icons-react';
import { Button, DropdownMenu, Toggle } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useIsSupport } from '~/shared/support.ts';
import { type Message } from './queries.ts';
import { useReact } from './changes.ts';

/** Meta takes only ❤️ from a page. */
const LOVE_ONLY = ['❤️'];

/** Emoji every other provider takes, Telegram's included. */
const EMOJIS = ['👍', '❤️', '🔥', '😁', '😢', '🙏'];

/** What members may put on a customer's message, by the conversation's kind; none where it can't show. */
const EMOJIS_OF: Record<string, string[] | undefined> = {
  facebook: LOVE_ONLY,
  instagram: LOVE_ONLY,
  telegram: EMOJIS,
  discord: EMOJIS,
  mail: EMOJIS,
};

/**
 * A message's emojis with how many have each. On a customer's message where the provider takes
 * them, a member's own are pressed and toggle, and the smiley adds one.
 */
export const Reactions = ({
  message,
  kind,
  showLabel = false,
}: {
  message: Message;
  kind: string;
  /** Shows the reaction trigger as a labeled outline button, for email action strips. */
  showLabel?: boolean;
}) => {
  const { t } = useTranslation('frontline');

  const react = useReact();

  const support = useIsSupport();
  const emojis = message.customerId && !support ? EMOJIS_OF[kind] : undefined;

  if (!emojis && message.reactions.length === 0) return null;

  const toggle = (emoji: string, remove: boolean) =>
    react.mutate({ id: message.id, emoji, remove });

  return (
    <div className="flex flex-wrap items-center gap-1">
      {message.reactions.map((reaction) => (
        <Toggle
          key={reaction.emoji}
          variant="outline"
          size="sm"
          pressed={reaction.mine}
          className={reaction.emoji.startsWith(':') ? 'disabled:opacity-100' : undefined}
          aria-label={t('reaction-count', '{{emoji}} {{count}}', reaction)}
          // A server's own emoji comes as its `:name:`, which only the customer can put there.
          disabled={!emojis || reaction.emoji.startsWith(':') || react.isPending}
          onPressedChange={(pressed) => toggle(reaction.emoji, !pressed)}
        >
          {reaction.emoji} {reaction.count}
        </Toggle>
      ))}
      {emojis && (
        <DropdownMenu>
          <DropdownMenu.Trigger
            render={
              showLabel ? (
                <Button variant="outline" size="sm">
                  <IconMoodSmile />
                  {t('react', 'React')}
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 opacity-0 group-hover:opacity-100 focus:opacity-100"
                  aria-label={t('add-reaction', 'Add a reaction')}
                >
                  <IconMoodSmile />
                </Button>
              )
            }
          />
          <DropdownMenu.Content align="start">
            <div className="flex gap-1">
              {emojis.map((emoji) => (
                <DropdownMenu.Item
                  key={emoji}
                  aria-label={emoji}
                  disabled={react.isPending}
                  onClick={() => toggle(emoji, false)}
                >
                  {emoji}
                </DropdownMenu.Item>
              ))}
            </div>
          </DropdownMenu.Content>
        </DropdownMenu>
      )}
    </div>
  );
};

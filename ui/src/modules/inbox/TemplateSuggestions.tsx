import { useQuery } from '@tanstack/react-query';
import { cn, editorText, Kbd } from 'erxes-ui';
import { type KeyboardEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDebounce } from 'use-debounce';
import { orpc } from '~/orpc.ts';
import { SEARCH_PAUSE_MS } from '~/shared/Pickers.tsx';

/** How many templates show under what the member types, as the old inbox showed. */
const SHOWN = 5;

/** The API's longest search; past it, a reply is a message, not a template's name. */
const LONGEST = 200;

/**
 * The channel's response templates whose name or text has what the member typed into the reply,
 * the old inbox's suggestions: ↑ and ↓ pick one, Enter puts it in place of the typed text, Esc
 * hides them until the text changes. Text that starts with `/` is the slash menu's.
 */
export const useTemplateSuggestions = ({
  channelId,
  html,
  enabled,
  onPick,
}: {
  channelId: string;
  html: string;
  enabled: boolean;
  onPick: (content: string) => void;
}) => {
  const typed = editorText(html).trim();

  const [search] = useDebounce(
    enabled && !typed.startsWith('/') && typed.length <= LONGEST ? typed : '',
    SEARCH_PAUSE_MS,
  );

  // The pick and the dismissal hold for the search they were made on, and reset with a new one.
  const [picked, setPicked] = useState({ search, index: -1 });
  const [dismissed, setDismissed] = useState<string | null>(null);

  const found = useQuery(
    orpc.responseTemplates.list.queryOptions({
      input: { channelId, search, limit: SHOWN },
      enabled: Boolean(search),
    }),
  );

  // A template the reply already is, just put in, isn't suggested again.
  const templates =
    search && dismissed !== search
      ? (found.data?.templates ?? []).filter(({ content }) => editorText(content).trim() !== typed)
      : [];

  const index = picked.search === search ? picked.index : -1;

  const pick = (content: string) => {
    setPicked({ search, index: -1 });
    onPick(content);
  };

  /** In the composer's capture phase, so the editor doesn't also take the keys it uses. */
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (
      templates.length === 0 ||
      event.nativeEvent.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.currentTarget.querySelector('.bn-suggestion-decorator')
    )
      return;

    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const chosen = templates[index];

    if (move) {
      setPicked({ search, index: Math.min(Math.max(index + move, 0), templates.length - 1) });
    } else if (event.key === 'Enter' && chosen) {
      pick(chosen.content);
    } else if (event.key === 'Escape') {
      setDismissed(search);
    } else {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  };

  return { templates, index, pick, onKeyDown };
};

type Suggestions = ReturnType<typeof useTemplateSuggestions>;

/** The suggested templates over the reply's editor, the one ↑ and ↓ reach marked. */
export const TemplateSuggestions = ({ templates, index, pick }: Suggestions) => {
  const { t } = useTranslation('frontline');

  if (templates.length === 0) return null;

  return (
    <div className="mx-2 mt-2 overflow-hidden rounded-lg border bg-popover text-sm shadow-sm">
      <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs text-muted-foreground">
        <span id="template-suggestions" className="font-medium">
          {t('response-templates', 'Response templates')}
        </span>
        {/* Kbd fades its text, so it takes the full text colour to stay readable. */}
        <span aria-hidden className="flex items-center gap-1 text-foreground">
          <Kbd variant="foreground">↑↓</Kbd>
          <Kbd variant="foreground">↵</Kbd>
          <Kbd variant="foreground">Esc</Kbd>
        </span>
      </div>
      <ul aria-labelledby="template-suggestions">
        {templates.map((template, position) => (
          <li key={template.id}>
            <button
              type="button"
              aria-current={position === index}
              // The editor keeps the cursor, so Enter and the arrows still reach the list.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(template.content)}
              className={cn(
                'flex w-full min-w-0 flex-col px-3 py-1.5 text-left hover:bg-accent',
                position === index && 'bg-accent',
              )}
            >
              <span className="truncate font-medium">{template.name}</span>
              <span className="truncate text-xs text-muted-foreground">
                {editorText(template.content)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

import { IconX } from '@tabler/icons-react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, Popover } from 'erxes-ui';
import { type KeyboardEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDebounce } from 'use-debounce';
import { z } from 'zod';
import { orpc } from '~/orpc.ts';
import { SEARCH_PAUSE_MS } from '~/shared/Pickers.tsx';

const Email = z.email();

type RecipientRow = {
  customerId: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
};

const RecipientChip = ({ email, onRemove }: { email: string; onRemove: () => void }) => {
  const { t } = useTranslation('frontline');

  return (
    <Badge variant="secondary">
      <span className="flex items-center gap-1">
        <span className="truncate">{email}</span>
        <button
          type="button"
          aria-label={t('remove-recipient', 'Remove {{email}}', { email })}
          className="text-muted-foreground hover:text-foreground"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
        >
          <IconX className="size-3" aria-hidden />
        </button>
      </span>
    </Badge>
  );
};

const SuggestionList = ({
  typed,
  canAddTyped,
  suggestions,
  onPick,
}: {
  typed: string;
  canAddTyped: boolean;
  suggestions: RecipientRow[];
  onPick: (email: string) => void;
}) => (
  <ul className="flex max-h-64 flex-col overflow-y-auto">
    {canAddTyped && (
      <li>
        <button
          type="button"
          className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent"
          onMouseDown={(event) => {
            event.preventDefault();
            onPick(typed);
          }}
        >
          {typed}
        </button>
      </li>
    )}
    {suggestions.map((row) => {
      const name = [row.firstName, row.lastName].filter(Boolean).join(' ');

      return (
        <li key={`${row.customerId}:${row.email}`}>
          <button
            type="button"
            className="flex w-full flex-col rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent"
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(row.email);
            }}
          >
            {name && <span className="truncate font-medium">{name}</span>}
            <span className="truncate text-muted-foreground">{row.email}</span>
          </button>
        </li>
      );
    })}
  </ul>
);

type MailRecipientsProps = {
  id?: string;
  label: string;
  value: string[];
  onChange: (emails: string[]) => void;
  placeholder?: string;
};

const useRecipientSuggestions = (query: string, value: string[], open: boolean) => {
  const [asked] = useDebounce(query, SEARCH_PAUSE_MS);

  const found = useQuery({
    ...orpc.integrations.mail.recipients.queryOptions({ input: { search: asked } }),
    placeholderData: keepPreviousData,
    enabled: open,
  });

  const suggestions = (found.data ?? []).filter((row) => !value.includes(row.email));
  const typed = query.trim().toLowerCase();

  const canAddTyped =
    Email.safeParse(typed).success &&
    !value.includes(typed) &&
    !suggestions.some((row) => row.email === typed);

  return { suggestions, typed, canAddTyped };
};

/**
 * Multi-address email recipient input with chips and customer autocomplete: searches core's
 * non-suppressed customer addresses as the member types, and accepts any typed email on Enter,
 * comma, or blur. Shared by inline email Reply/Forward and New Mail.
 */
export const MailRecipients = (props: MailRecipientsProps) => {
  const { id, label, value, onChange, placeholder } = props;
  const anchorRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const { suggestions, typed, canAddTyped } = useRecipientSuggestions(query, value, open);

  const add = (raw: string) => {
    const email = raw.trim().toLowerCase();

    if (!Email.safeParse(email).success) return false;

    if (!value.includes(email)) onChange([...value, email]);

    setQuery('');

    return true;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;

    if ((event.key === 'Enter' || event.key === ',') && add(query)) {
      event.preventDefault();

      if (event.metaKey || event.ctrlKey) event.stopPropagation();
      setOpen(false);
    } else if (event.key === 'Backspace' && !query && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div ref={anchorRef} className="flex min-w-0 flex-1 flex-wrap items-center gap-1 py-1">
      {value.map((email) => (
        <RecipientChip
          key={email}
          email={email}
          onRemove={() => onChange(value.filter((item) => item !== email))}
        />
      ))}
      <input
        id={id}
        type="text"
        value={query}
        aria-label={label}
        placeholder={value.length === 0 ? placeholder : ''}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          if (query.trim()) add(query);
          setOpen(false);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        className="min-w-0 flex-1 bg-background text-sm outline-none"
      />
      <Popover
        modal={false}
        open={open && (canAddTyped || suggestions.length > 0)}
        onOpenChange={setOpen}
      >
        <Popover.Content
          anchor={anchorRef}
          variant="compact"
          align="start"
          className="w-72"
          initialFocus={false}
          finalFocus={false}
        >
          <SuggestionList
            typed={typed}
            canAddTyped={canAddTyped}
            suggestions={suggestions}
            onPick={(email) => {
              add(email);
              setOpen(false);
            }}
          />
        </Popover.Content>
      </Popover>
    </div>
  );
};

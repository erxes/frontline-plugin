import { cn, RecordLink, type RecordRef, Skeleton } from 'erxes-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PanelNote } from './Panel.tsx';

/** A panel tab's body: what adds one first, then the list. */
export const TabBody = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col gap-4 px-4 py-3">{children}</div>
);

/** A short list of records in a panel: loading, why it failed, "none yet", or the rows. */
export const RecordRows = ({
  loading = false,
  error = null,
  empty,
  none,
  children,
}: {
  loading?: boolean;
  error?: Error | null;
  empty: boolean;
  /** What an empty list says; "None yet" when left out. */
  none?: string;
  children: ReactNode;
}) => {
  const { t } = useTranslation('frontline');

  if (loading) return <Skeleton className="h-9 w-full" />;

  if (error)
    return (
      <p role="alert" className="py-1 text-sm text-destructive-text">
        {error.message}
      </p>
    );

  if (empty) return <PanelNote>{none ?? t('none-yet', 'None yet')}</PanelNote>;

  // A row's hover reaches past its text, which lines up with the header.
  return <ul className="-mx-2 flex flex-col">{children}</ul>;
};

/**
 * One record of a list: an icon in a tile, its reference (greyed, such as a ticket's number) and
 * name, then a small line of `details`; a link to it. A `closed` one is faded. `action` is a
 * button beside it, such as Remove.
 */
export const RecordRow = ({
  record,
  icon,
  reference,
  name,
  closed = false,
  details,
  action,
}: {
  record: RecordRef & { tab?: string };
  icon: ReactNode;
  reference?: string | null;
  name: string;
  closed?: boolean;
  details?: ReactNode;
  action?: ReactNode;
}) => (
  <li className="flex items-center gap-1">
    <RecordLink record={record} look="row">
      <span
        aria-hidden="true"
        className="flex size-8 flex-none items-center justify-center rounded-md border bg-background text-muted-foreground *:size-4"
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn('truncate text-sm font-medium', closed && 'text-muted-foreground')}>
          {reference && (
            <span className="font-normal text-muted-foreground tabular-nums">{reference}</span>
          )}
          {/* A real space, so the name reads as two words, not "T-11Fix". */}
          {reference && ' '}
          {name}
        </span>
        {details && (
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            {details}
          </span>
        )}
      </span>
    </RecordLink>
    {action}
  </li>
);

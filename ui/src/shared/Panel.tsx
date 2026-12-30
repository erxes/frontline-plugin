import {
  type Icon,
  IconCalendarPlus,
  IconCalendarUp,
  IconChevronRight,
  IconUser,
} from '@tabler/icons-react';
import { cn, PanelField, PanelSection, Skeleton, Switch, TextField, useFormat } from 'erxes-ui';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { MemberChip } from './Person.tsx';

// Only record panel slots import this file, so it loads with them and stays out of the page
// module web loads on every page.

/**
 * A record panel's fields, read only `when` the member may not change them: their values still
 * read as text, not as greyed-out buttons. Links to members stay outside it, since a disabled
 * fieldset turns their buttons off.
 */
export const ReadOnly = ({ when, children }: { when: boolean; children: ReactNode }) => (
  <fieldset
    disabled={when}
    className="contents [&_button:disabled]:cursor-default [&_button:disabled]:opacity-100"
  >
    {children}
  </fieldset>
);

/** A record panel while it loads: grey rows where its icon, label and value will be. */
export const PanelSkeleton = ({ rows = 6 }: { rows?: number }) => (
  <div className="flex flex-col gap-2 px-4 py-4" aria-busy="true">
    {Array.from({ length: rows }, (_, index) => (
      <div key={index} className="flex min-h-9 items-center gap-3">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-6 flex-1" />
      </div>
    ))}
  </div>
);

/** Why a record, a tab or a save failed; `bare` in a form or a section, which bring the edges. */
export const PanelError = ({ children, bare = false }: { children: ReactNode; bare?: boolean }) => (
  <p role="alert" className={cn('text-sm text-destructive-text', !bare && 'px-4 py-3')}>
    {children}
  </p>
);

/** What a section is for, or that it holds nothing yet. */
export const PanelNote = ({ children }: { children: ReactNode }) => (
  <p className="py-1 text-sm text-muted-foreground">{children}</p>
);

/** A record's name in its header, renamed in place; only text for a member who may not. */
export const TitleField = ({
  scope,
  value,
  canEdit,
  onSave,
}: {
  scope: string;
  value: string;
  canEdit: boolean;
  onSave: (name: string) => void;
}) => {
  const { t } = useTranslation('frontline');

  if (!canEdit) return value;

  return (
    <TextField
      scope={scope}
      value={value}
      placeholder={t('name', 'Name')}
      variant="title"
      onSave={(next) => {
        const name = next.trim();

        if (name && name !== value) onSave(name);
      }}
    />
  );
};

/** A record panel row that only reads; an `empty` one waits behind its section's empty fields. */
export const InfoRow = ({
  icon,
  label,
  empty,
  children,
}: {
  icon: Icon;
  label: string;
  empty?: boolean;
  children: ReactNode;
}) => (
  <PanelField icon={icon} label={label} cell={false} empty={empty}>
    <span className="flex min-w-0 items-center gap-2 px-2">{children}</span>
  </PanelField>
);

/** A yes or no in a record panel, switched in place. */
export const SwitchRow = ({
  icon,
  label,
  empty,
  ...props
}: { icon: Icon; label: string; empty?: boolean } & Omit<
  ComponentProps<typeof Switch>,
  'className'
>) => (
  <PanelField icon={icon} label={label} cell={false} empty={empty}>
    <span className="flex px-2">
      <Switch aria-label={label} {...props} />
    </span>
  </PanelField>
);

/** A record panel's link to one of the record's pages, with how many records it holds. */
export const PageLink = ({
  to,
  label,
  count,
}: {
  to: string;
  label: string;
  count?: ReactNode;
}) => (
  <Link
    to={to}
    className="flex min-h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md px-2 text-sm hover:bg-accent focus-visible:shadow-focus focus-visible:outline-hidden"
  >
    <span className="truncate">{label}</span>
    <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
      <span className="truncate">{count}</span>
      <IconChevronRight className="size-4 shrink-0" aria-hidden />
    </span>
  </Link>
);

/** Who made the record and when, and when it last changed: the last section of its Detail. */
export const RecordMeta = ({
  createdBy,
  createdAt,
  updatedAt,
  children,
}: {
  createdBy?: string | null;
  createdAt: Date;
  updatedAt?: Date;
  /** The record's other dates, before these. */
  children?: ReactNode;
}) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  return (
    <PanelSection title={t('record', 'Record')}>
      {children}
      {createdBy && (
        <InfoRow icon={IconUser} label={t('created-by', 'Created by')}>
          <MemberChip id={createdBy} />
        </InfoRow>
      )}
      <InfoRow icon={IconCalendarPlus} label={t('created-at', 'Created at')}>
        {format.dateTime(createdAt)}
      </InfoRow>
      {updatedAt && (
        <InfoRow icon={IconCalendarUp} label={t('updated-at', 'Updated at')}>
          {format.dateTime(updatedAt)}
        </InfoRow>
      )}
    </PanelSection>
  );
};

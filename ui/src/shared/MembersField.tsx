import { IconChevronDown, IconPlus } from '@tabler/icons-react';
import { Button, cn, Combobox, Popover } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInForm } from './hooks.ts';
import { MemberChip } from './Person.tsx';
import { MemberOptions } from './MemberPicker.tsx';

/**
 * Team members in a panel row or a form's, drawn as core's owner field is: a click on a name shows
 * who they are, and the rest of the row changes them; with none, "+ Add". `single` keeps one
 * member and closes on the pick; `readOnly` only shows them.
 */
export const MembersField = ({
  label,
  value,
  onValueChange,
  single,
  noneLabel,
  readOnly = false,
}: {
  label: string;
  value: string[];
  onValueChange: (ids: string[]) => void;
  single?: boolean;
  noneLabel?: string;
  readOnly?: boolean;
}) => {
  const { t } = useTranslation('frontline');
  const [open, setOpen] = useState(false);
  const inForm = useInForm();
  const add = t('add', 'Add');
  const picked = value.length > 0;

  return (
    <div
      className={cn(
        'flex min-h-9 min-w-0 flex-wrap items-center gap-1 px-1 py-0.5',
        inForm && 'rounded border border-input',
      )}
    >
      {value.map((id) => (
        <div key={id} className="flex min-w-0 overflow-hidden">
          <MemberChip id={id} />
        </div>
      ))}
      {readOnly && !picked && (
        <span className="px-1 text-muted-foreground">{noneLabel ?? t('none', 'None')}</span>
      )}
      {!readOnly && (
        <Popover open={open} onOpenChange={setOpen}>
          <Popover.Trigger
            render={
              <Button
                variant="ghost"
                tone="muted"
                data-panel-inline=""
                aria-label={picked ? t('change-label', 'Change {{label}}', { label }) : add}
                className={cn('min-w-8 flex-1', picked ? 'justify-end' : 'justify-start')}
              />
            }
          >
            {picked ? (
              <IconChevronDown aria-hidden="true" className="opacity-50" />
            ) : (
              <>
                <IconPlus aria-hidden="true" />
                {add}
              </>
            )}
          </Popover.Trigger>
          <Combobox.Content align="end">
            <MemberOptions
              value={value}
              multiple={!single}
              noneLabel={noneLabel}
              searchPlaceholder={label}
              onValueChange={(ids) => {
                onValueChange(ids);

                if (single) setOpen(false);
              }}
            />
          </Combobox.Content>
        </Popover>
      )}
    </div>
  );
};

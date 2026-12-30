import { IconTrash } from '@tabler/icons-react';
import {
  Button,
  Combobox,
  Command,
  CommandBar,
  Popover,
  RecordList,
  RecordTable,
  RecordTableInlineCell,
  Separator,
  useConfirm,
  RecordLink,
  type RecordRef,
} from 'erxes-ui';
import { type ComponentProps, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

export type RowAction = { value: string; icon: ReactNode; label: string; onSelect: () => void };

/** A menu of actions that `trigger`, a button, opens; picking one closes it. */
export const ActionsMenu = ({
  trigger,
  actions,
}: {
  trigger: ComponentProps<typeof Popover.Trigger>['render'];
  actions: RowAction[];
}) => {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={trigger} />
      <Combobox.Content>
        <Command shouldFilter={false}>
          <Command.List>
            {actions.map((action) => (
              <Command.Item
                key={action.value}
                value={action.value}
                onSelect={() => {
                  setOpen(false);
                  action.onSelect();
                }}
              >
                {action.icon} {action.label}
              </Command.Item>
            ))}
          </Command.List>
        </Command>
      </Combobox.Content>
    </Popover>
  );
};

/** A row's actions behind the table's "more" button; `label` names the row for screen readers. */
export const RowActions = ({ label, actions }: { label: string; actions: RowAction[] }) => (
  <ActionsMenu
    trigger={<RecordTable.MoreButton className="size-full" aria-label={label} />}
    actions={actions}
  />
);

/**
 * A record's own name in its list: a link that opens it in core's side panel, and Ctrl, ⌘ or
 * middle click its own page.
 */
export const RecordNameCell = ({
  record,
  children,
}: {
  record: RecordRef;
  children: ReactNode;
}) => (
  <RecordTableInlineCell>
    <RecordLink record={record}>
      <span className="block truncate font-medium">{children}</span>
    </RecordLink>
  </RecordTableInlineCell>
);

/** Secondary text, such as a description, cut to the cell's width. */
export const TextCell = ({ value }: { value: string | null }) => (
  <RecordTableInlineCell>
    <span className="text-muted-foreground truncate">{value}</span>
  </RecordTableInlineCell>
);

export type BulkActions = (selected: string[], clear: () => void) => ReactNode;

/**
 * The bar under a table while rows are selected: how many, and what `children`
 * do with their ids. `clear` unselects them.
 */
export const SelectionBar = ({ children }: { children: BulkActions }) => {
  const { table } = RecordTable.useRecordTable();

  const selected = RecordTable.useRecordTableState((_, current) =>
    current.getFilteredSelectedRowModel().rows.map((row) => row.id),
  );

  return (
    <BulkBar selected={selected} clear={() => table.resetRowSelection()}>
      {children}
    </BulkBar>
  );
};

/**
 * The selection bar under a `RecordList`, for the picked rows of `shown`, the ids the list
 * shows: a row that left the list stays picked in the list's selection until it is cleared.
 */
export const ListSelectionBar = ({
  shown,
  children,
}: {
  shown: string[];
  children: BulkActions;
}) => {
  const selection = RecordList.useSelection();

  return (
    <BulkBar selected={shown.filter(selection.has)} clear={selection.clear}>
      {children}
    </BulkBar>
  );
};

/** The selection bar itself: how many `selected`, and what `children` do with them. */
const BulkBar = ({
  selected,
  clear,
  children,
}: {
  selected: string[];
  clear: () => void;
  children: BulkActions;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <CommandBar open={selected.length > 0}>
      <CommandBar.Bar className="max-w-screen">
        <CommandBar.Value onClose={clear}>
          {t('n-selected', { defaultValue: '{{count}} selected', count: selected.length })}
        </CommandBar.Value>
        <Separator.Inline />
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain *:min-w-max">
          {children(selected, clear)}
        </div>
      </CommandBar.Bar>
    </CommandBar>
  );
};

/** The bar's delete button, or `label` for a softer removal. */
export const DeleteButton = ({
  onClick,
  disabled,
  label,
}: {
  onClick: () => void;
  disabled: boolean;
  label?: string;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <Button variant="secondary" tone="destructive" disabled={disabled} onClick={onClick}>
      <IconTrash />
      {label ?? t('delete', 'Delete')}
    </Button>
  );
};

/** Asks for "delete" to be typed under `message`; resolves when the member confirms. */
export const useConfirmDelete = () => {
  const { t } = useTranslation('frontline');
  const { confirm } = useConfirm();

  return (message: string) =>
    confirm({
      message,
      options: {
        confirmationValue: 'delete',
        okLabel: t('delete', 'Delete'),
        description: t('action-permanent', 'This action is permanent and cannot be undone.'),
      },
    });
};

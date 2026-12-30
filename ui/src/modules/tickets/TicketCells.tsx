import {
  IconAntennaBars2,
  IconAntennaBars3,
  IconAntennaBars4,
  IconAntennaBars5,
  IconAntennaBarsOff,
  IconArchive,
  IconDots,
  IconEye,
  IconEyeOff,
  IconLink,
  IconRestore,
  IconTrash,
} from '@tabler/icons-react';
import { orpc as core } from '@erxes/core-contract/client';
import { useQuery } from '@tanstack/react-query';
import { Button, cn, CopyText, RecordLink, Select, toast } from 'erxes-ui';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { type Priority, PRIORITIES, usePriorityNames } from '@/pipelines/queries.ts';
import { StageIcon } from '@/pipelines/StageIcon.tsx';
import { pageOf, TICKET_TYPE } from '~/plugin.ts';
import { MemberCell } from '~/shared/MemberPicker.tsx';
import { ActionsMenu, type RowAction } from '~/shared/Records.tsx';
import { usePrefetch } from '~/shared/prefetch.ts';
import { prefetchTicket, type TicketRow, type TicketRowActions, useChoices } from './queries.ts';

type Variant = ComponentProps<typeof Select.Trigger>['variant'];

export const TicketNumber = ({ number }: { number: string | null }) =>
  number && (
    <CopyText value={number} className="max-w-full break-all text-left">
      <span className="text-xs text-muted-foreground tabular-nums">{number}</span>
    </CopyText>
  );

/**
 * A link to the ticket, drawn as `children`: it opens in core's side panel, and Ctrl, ⌘ or middle
 * click its own page. Pointing at it loads the panel first.
 */
export const TicketLink = ({ ticket, children }: { ticket: TicketRow; children: ReactNode }) => {
  const prefetch = usePrefetch(prefetchTicket);

  return (
    <span className="flex max-w-full min-w-0" {...prefetch(ticket.id)}>
      <RecordLink record={{ contentType: TICKET_TYPE, contentId: ticket.id }} title={ticket.name}>
        <span className="block truncate font-medium">{children}</span>
      </RecordLink>
    </span>
  );
};

/** The ticket's name, a link to it, over its number. */
export const TicketName = ({ ticket }: { ticket: TicketRow }) => (
  <div className="flex min-w-0 flex-col items-start">
    <TicketLink ticket={ticket}>{ticket.name}</TicketLink>
    <TicketNumber number={ticket.number} />
  </div>
);

/** A pipeline's statuses by stage, each with its stage's icon in its colour. */
export const StatusSelect = ({
  pipelineId,
  value,
  onChange,
  label,
  variant,
  fit = false,
  disabled,
}: {
  pipelineId: string;
  value: string;
  onChange: (statusId: string) => void;
  label: string;
  variant?: Variant;
  /** As wide as its status, under a ticket's name, instead of filling its row. */
  fit?: boolean;
  disabled?: boolean;
}) => {
  const statuses = useChoices().statuses.filter((status) => status.pipelineId === pipelineId);

  return (
    <Select value={value} onValueChange={(next) => next && onChange(next)} disabled={disabled}>
      <Select.Trigger variant={variant} aria-label={label} className={fit ? 'w-auto' : undefined}>
        <Select.Value placeholder={label} />
      </Select.Trigger>
      <Select.Content>
        {statuses.map((status) => (
          <Select.Item key={status.id} value={status.id} disabled={!status.canMove}>
            <span className="flex items-center gap-2">
              <StageIcon type={status.type} color={status.color} />
              <span className="truncate" title={status.name}>
                {status.name}
              </span>
            </span>
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
};

const PRIORITY_ICONS: Record<Priority, typeof IconAntennaBarsOff> = {
  4: IconAntennaBars5,
  3: IconAntennaBars4,
  2: IconAntennaBars3,
  1: IconAntennaBars2,
  0: IconAntennaBarsOff,
};

const colors = [
  'text-muted-foreground',
  'text-info-text',
  'text-success-text',
  'text-warning-text',
  'text-destructive-text',
];

export const PriorityIcon = ({ priority }: { priority: Priority }) => {
  const Icon = PRIORITY_ICONS[priority];

  return <Icon className={cn('size-4 shrink-0', colors[priority])} />;
};

/** A priority's icon and name; `named` false leaves the name to the label. */
const PriorityLabel = ({ priority, named = true }: { priority: Priority; named?: boolean }) => {
  const name = usePriorityNames()[priority];

  return (
    <span className="flex items-center gap-2">
      <PriorityIcon priority={priority} />
      {named && name}
    </span>
  );
};

/**
 * The five priorities, critical to none. `quiet`, in a row, shows no priority as its icon alone,
 * so a list of unset ones doesn't repeat "No priority", and fits the trigger to it.
 */
export const PrioritySelect = ({
  value,
  onChange,
  label,
  variant,
  quiet,
  disabled,
}: {
  value: Priority;
  onChange: (priority: Priority) => void;
  label: string;
  variant?: Variant;
  quiet?: boolean;
  disabled?: boolean;
}) => {
  return (
    <Select
      disabled={disabled}
      value={String(value)}
      onValueChange={(next) =>
        onChange(PRIORITIES.find((priority) => String(priority) === next) ?? 0)
      }
    >
      <Select.Trigger variant={variant} aria-label={label} className={quiet ? 'w-auto' : undefined}>
        <Select.Value>
          <PriorityLabel priority={value} named={!quiet || value > 0} />
        </Select.Value>
      </Select.Trigger>
      <Select.Content>
        {PRIORITIES.map((priority) => (
          <Select.Item key={priority} value={String(priority)}>
            <PriorityLabel priority={priority} />
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
};

/** The ticket's status; picking another moves it. */
export const StatusCell = ({ ticket, act }: { ticket: TicketRow; act: TicketRowActions }) => {
  const { t } = useTranslation('frontline');

  return (
    <StatusSelect
      pipelineId={ticket.pipelineId}
      value={ticket.statusId}
      onChange={(statusId) => act.edit(ticket.id, { statusId })}
      label={t('status-of', 'Status of {{name}}', { name: ticket.name })}
      variant="flush"
      disabled={!ticket.canMove}
    />
  );
};

export const PriorityCell = ({ ticket, act }: { ticket: TicketRow; act: TicketRowActions }) => {
  const { t } = useTranslation('frontline');

  return (
    <PrioritySelect
      disabled={!ticket.canEdit}
      value={ticket.priority}
      onChange={(priority) => act.edit(ticket.id, { priority })}
      label={t('priority-of', 'Priority of {{name}}', { name: ticket.name })}
      variant="flush"
      quiet
    />
  );
};

export const AssigneeCell = ({ ticket, act }: { ticket: TicketRow; act: TicketRowActions }) => {
  const { t } = useTranslation('frontline');

  return (
    <MemberCell
      scope={`frontline-ticket.${ticket.id}.assignee`}
      value={ticket.assigneeId}
      onValueChange={(assigneeId) => act.edit(ticket.id, { assigneeId })}
      noneLabel={t('no-assignee', 'No assignee')}
      // A row without one stays blank, as the old list's did; the cell still opens the picker.
      placeholder=""
      aria-label={
        ticket.assigneeId
          ? undefined
          : t('assignee-of', 'Assignee of {{name}}', { name: ticket.name })
      }
    />
  );
};

/**
 * Follow or unfollow it as the signed-in member, copy its page's link, archive or unarchive, and
 * delete for its channel's admins.
 */
export const useTicketActions = (ticket: TicketRow, act: TicketRowActions): RowAction[] => {
  const { t } = useTranslation('frontline');
  const me = useQuery(core.auth.me.queryOptions()).data?.user.id;
  const archived = ticket.state === 'archived';
  const following = !!me && ticket.subscribedUserIds.includes(me);

  return [
    ...(me
      ? [
          {
            value: 'follow',
            icon: following ? <IconEyeOff /> : <IconEye />,
            label: following ? t('unfollow', 'Unfollow') : t('follow', 'Follow'),
            onSelect: () => act.follow(ticket.id, !following),
          },
        ]
      : []),
    {
      value: 'copy-link',
      icon: <IconLink />,
      label: t('copy-link', 'Copy link'),
      // A page served over plain http has no clipboard, so that says so instead of nothing.
      onSelect: () =>
        void Promise.resolve()
          .then(() =>
            navigator.clipboard.writeText(
              new URL(pageOf('tickets')(ticket.id), location.origin).href,
            ),
          )
          .then(
            () => toast({ title: t('link-copied', 'Link copied') }),
            () =>
              toast({
                variant: 'destructive',
                title: t('link-not-copied', 'The browser blocked copying the link'),
              }),
          ),
    },
    {
      value: 'archive',
      icon: archived ? <IconRestore /> : <IconArchive />,
      label: archived ? t('unarchive', 'Unarchive') : t('archive', 'Archive'),
      onSelect: () => act.edit(ticket.id, { state: archived ? 'active' : 'archived' }),
    },
    ...(ticket.canManage
      ? [
          {
            value: 'delete',
            icon: <IconTrash />,
            label: t('delete', 'Delete'),
            onSelect: () => void act.deleteTickets([ticket.id]),
          },
        ]
      : []),
  ];
};

/** The ticket's actions behind a "more" button, on a list row or a board card. */
export const TicketMenu = ({ ticket, act }: { ticket: TicketRow; act: TicketRowActions }) => {
  const { t } = useTranslation('frontline');

  return (
    <ActionsMenu
      trigger={
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('ticket-actions', 'Actions for {{name}}', { name: ticket.name })}
        >
          <IconDots />
        </Button>
      }
      actions={useTicketActions(ticket, act)}
    />
  );
};

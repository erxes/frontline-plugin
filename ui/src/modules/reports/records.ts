import { contactQueries, memberQueries } from '@erxes/core-contract/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { customerTitle, memberName, type TConditionGroup, type TConditionRule } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useCallStatusNames, useDirectionNames } from '@/calls/CallFields.tsx';
import { durationText } from '@/calls/queries.ts';
import { useStatusNames } from '@/inbox/InboxFilter.tsx';
import { usePriorityNames } from '@/pipelines/queries.ts';
import { orpc } from '~/orpc.ts';
import { CALL_TYPE, CONVERSATION_TYPE, TICKET_TYPE } from '~/plugin.ts';
import { useKindNames } from '~/shared/kinds.tsx';
import { between, filtersOn } from '~/shared/listPath.ts';
import { choicesQuery } from '~/shared/reference.ts';
import { useReportDate } from './period.ts';
import type { CardSpec, Records } from './cards.ts';

/** A list row's cell: text, a number, a member or a customer by name, or a link. */
export type Cell =
  | string
  | number
  | { member: string | null }
  | { customer: string | null }
  | { url: string; label: string };

type Line = {
  id: string;
  cells: Cell[];
  /** The record the row opens when it isn't its own: a post's thread, or null for none. */
  opens?: string | null;
};

export type Page = {
  lines: Line[];
  nextCursor: string | null;
  totalCount?: number;
  /** Of posts, when Meta's counts were last read, or null before the first time. */
  synced?: Date | null;
};

/** How many rows a page of the card shows, and how many an export asks for at a time. */
export const PAGE = 10;

/** The key every list card's pages are cached under. */
export const RECORDS_KEY = ['frontline', 'report-list'];
const EXPORT_PAGE = 50;

/** The Facebook page's list keeps to Facebook and Instagram conversations. */
const META_RULE: TConditionRule = {
  path: 'subject.kind',
  op: 'in',
  value: ['facebook', 'facebook-post', 'instagram'],
};

/**
 * The list's filter: the card's, and the days of its period on the date the report counts by.
 * A conversation list shows every status and a ticket list archived tickets too, unless the
 * card's filter names them, as the report counts them all.
 */
export const listFilter = (
  { records, section }: Pick<CardSpec, 'records' | 'section'>,
  filter: TConditionGroup | null,
  range: { from: Date; to: Date },
) => {
  const rules: TConditionGroup['rules'] = between(
    records === 'calls' ? 'subject.startedAt' : 'subject.createdAt',
    range,
  );

  if (records === 'conversations' && section === 'meta') rules.push(META_RULE);

  if (records === 'conversations' && !filtersOn(filter, 'subject.status'))
    rules.push({ path: 'subject.status', op: 'in', value: ['new', 'open', 'resolved'] });

  if (records === 'tickets' && !filtersOn(filter, 'subject.state'))
    rules.push({ path: 'subject.state', op: 'in', value: ['active', 'archived'] });

  if (filter) rules.push(filter);

  return JSON.stringify({ match: 'all', rules });
};

/** The words a list's cells need. */
export const useListLabels = () => {
  const { t } = useTranslation('frontline');
  const date = useReportDate();

  return {
    t,
    day: (value: Date) => date(value).slice(0, 'yyyy-MM-dd'.length),
    date,
    kinds: useKindNames(),
    conversationStatuses: useStatusNames(),
    priorities: usePriorityNames(),
    statuses: useQuery(choicesQuery).data?.statuses ?? [],
    callStatuses: useCallStatusNames(),
    directions: useDirectionNames(),
  };
};

type Labels = ReturnType<typeof useListLabels>;

/** Each list: its record type, its columns and a page of rows, from the list procedure. */
export const SOURCES: Record<
  Records,
  {
    contentType: string;
    heads: (labels: Labels) => string[];
    fetch: (
      filter: string,
      cursor: string | undefined,
      limit: number,
      labels: Labels,
    ) => Promise<Page>;
    /** More columns than the page fits: they keep their widths and the card scrolls. */
    wide?: true;
  }
> = {
  conversations: {
    contentType: CONVERSATION_TYPE,
    heads: ({ t }: Labels) => [
      t('customer', 'Customer'),
      t('last-message', 'Last message'),
      t('channel', 'Channel'),
      t('source', 'Source'),
      t('status', 'Status'),
      t('assignee', 'Assignee'),
      t('created-at', 'Created at'),
    ],
    fetch: (filter: string, cursor: string | undefined, limit: number, labels: Labels) =>
      orpc.conversations.list.call({ filter, cursor, limit }).then((page) => ({
        ...page,
        lines: page.conversations.map((row) => ({
          id: row.id,
          cells: [
            { customer: row.customerId },
            row.content ?? '',
            row.channelName,
            labels.kinds[row.kind] ?? row.kind,
            labels.conversationStatuses[row.status],
            { member: row.assigneeId },
            labels.date(row.createdAt),
          ],
        })),
      })),
  },
  tickets: {
    contentType: TICKET_TYPE,
    heads: ({ t }: Labels) => [
      t('name', 'Name'),
      t('number', 'Number'),
      t('status', 'Status'),
      t('priority', 'Priority'),
      t('assignee', 'Assignee'),
      t('created-at', 'Created at'),
    ],
    fetch: (filter: string, cursor: string | undefined, limit: number, labels: Labels) =>
      orpc.tickets.list.call({ filter, cursor, limit, sort: 'createdAt' }).then((page) => ({
        ...page,
        lines: page.tickets.map((row) => ({
          id: row.id,
          cells: [
            row.name,
            row.number ?? '',
            labels.statuses.find((status) => status.id === row.statusId)?.name ?? '',
            labels.priorities[row.priority] ?? '',
            { member: row.assigneeId },
            labels.date(row.createdAt),
          ],
        })),
      })),
  },
  calls: {
    contentType: CALL_TYPE,
    heads: ({ t }: Labels) => [
      t('customer-phone', 'Customer phone'),
      t('direction', 'Direction'),
      t('status', 'Status'),
      t('answered-by', 'Answered by'),
      t('duration', 'Duration'),
      t('started-at', 'Started at'),
    ],
    fetch: (filter: string, cursor: string | undefined, limit: number, labels: Labels) =>
      orpc.calls.list.call({ filter, cursor, limit }).then((page) => ({
        ...page,
        lines: page.calls.map((row) => ({
          id: row.id,
          cells: [
            row.customerPhone,
            labels.directions[row.direction],
            labels.callStatuses[row.status],
            { member: row.answeredBy },
            durationText(row.durationSec),
            labels.date(row.startedAt),
          ],
        })),
      })),
  },
  posts: {
    contentType: CONVERSATION_TYPE,
    wide: true,
    heads: ({ t }: Labels) => [
      t('meta-post', 'Post'),
      t('meta-posted', 'Posted'),
      t('meta-comments', 'Comments'),
      t('replies', 'Replies'),
      t('meta-commenters', 'Commenters'),
      t('meta-comments-there', 'Comments on Meta'),
      t('meta-reactions', 'Reactions'),
      t('meta-shares', 'Shares'),
      t('last-activity', 'Last activity'),
      t('link', 'Link'),
    ],
    fetch: (filter: string, cursor: string | undefined, limit: number, labels: Labels) =>
      orpc.reports.metaPosts.call({ filter, cursor, limit }).then((page) => ({
        ...page,
        synced: page.posts.reduce<Date | null>(
          (last, { syncedAt }) => (last && last > syncedAt ? last : syncedAt),
          null,
        ),
        lines: page.posts.map((row) => ({
          id: row.id,
          opens: row.conversationId,
          cells: [
            row.content || row.id,
            labels.day(row.createdAt),
            row.comments,
            row.replies,
            row.commenters,
            row.metaComments ?? '–',
            row.reactions ?? '–',
            row.shares ?? '–',
            row.lastActivityAt ? labels.day(row.lastActivityAt) : '–',
            row.permalink
              ? { url: row.permalink, label: labels.t('open-facebook-post', 'Open post') }
              : '–',
          ],
        })),
      })),
  },
};

/** The customer a cell names, if it names one. */
const customerIdOf = (cell: Cell) =>
  typeof cell === 'object' && 'customer' in cell ? cell.customer : null;

/** Every row of the list under `filter`, as text for a CSV, `EXPORT_PAGE` at a time, members by name. */
export const useExportRecords = (records: Records) => {
  const labels = useListLabels();
  const queryClient = useQueryClient();
  const source = SOURCES[records];

  return async (filter: string) => {
    const team = await queryClient.query(memberQueries.team);
    const members = new Map(team.data.map((member) => [member.id, memberName(member)]));
    const rows: string[][] = [];
    let cursor: string | undefined;

    do {
      const page = await source.fetch(filter, cursor, EXPORT_PAGE, labels);
      const cells = page.lines.flatMap((line) => line.cells);
      const customerIds = new Set(cells.flatMap((cell) => customerIdOf(cell) ?? []));

      const customers = new Map(
        await Promise.all(
          [...customerIds].map(async (id) => {
            const customer = await queryClient.query(contactQueries.customer(id));

            return [id, customerTitle(customer)] as const;
          }),
        ),
      );

      const text = (cell: Cell) => {
        if (typeof cell === 'string' || typeof cell === 'number') return String(cell);

        if ('url' in cell) return cell.url;

        if ('member' in cell) return cell.member ? (members.get(cell.member) ?? cell.member) : '';

        return (cell.customer && customers.get(cell.customer)) || labels.t('visitor', 'Visitor');
      };

      rows.push(...page.lines.map((line) => line.cells.map(text)));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);

    return { heads: source.heads(labels), rows };
  };
};

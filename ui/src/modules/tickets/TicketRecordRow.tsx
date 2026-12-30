import { IconArchive, IconTicket } from '@tabler/icons-react';
import { useFormat } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { StageIcon } from '@/pipelines/StageIcon.tsx';
import { TICKET_TYPE } from '~/plugin.ts';
import { MemberLine } from '~/shared/Person.tsx';
import { RecordRow } from '~/shared/RecordRows.tsx';
import type { TicketRow, useChoices } from './queries.ts';

type Status = ReturnType<typeof useChoices>['statuses'][number];

/** A ticket in another record's list: its number and name, then its status, who has it and when it is due. */
export const TicketRecordRow = ({
  ticket,
  status,
}: {
  ticket: TicketRow;
  status: Status | undefined;
}) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const archived = ticket.state === 'archived';

  return (
    <RecordRow
      record={{ contentType: TICKET_TYPE, contentId: ticket.id }}
      icon={status ? <StageIcon type={status.type} color={status.color} /> : <IconTicket />}
      reference={ticket.number}
      name={ticket.name}
      closed={archived}
      details={
        <>
          {status && <span className="truncate">{status.name}</span>}
          {archived && (
            <span className="inline-flex items-center gap-1">
              <IconArchive aria-hidden className="size-3.5" />
              {t('archived', 'Archived')}
            </span>
          )}
          {ticket.assigneeId && <MemberLine id={ticket.assigneeId} size="sm" />}
          {ticket.targetDate && (
            <span>{t('due-on', 'Due {{date}}', { date: format.date(ticket.targetDate) })}</span>
          )}
        </>
      }
    />
  );
};

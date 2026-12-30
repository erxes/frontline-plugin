import { contactQueries } from '@erxes/core-contract/client';
import {
  IconCalendarCheck,
  IconCalendarClock,
  IconCircles,
  IconForms,
  IconGitBranch,
  IconMessage,
  IconRestore,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  ContactLink,
  PanelSection,
  RecordFacts,
  RecordLink,
  RecordNextStep,
  Skeleton,
  Spinner,
  type TRecordFact,
  type TRecordSlotProps,
  useFormat,
} from 'erxes-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { conversationPath, FORM_SUBMISSION_TYPE, PIPELINE_TYPE } from '~/plugin.ts';
import { ChannelLink } from '~/shared/ChannelSelect.tsx';
import { InfoRow, PanelError, RecordMeta, TitleField } from '~/shared/Panel.tsx';
import { RecordRow, RecordRows } from '~/shared/RecordRows.tsx';
import { useSlaClock } from './SlaBadge.tsx';
import { StatusSelect, TicketMenu } from './TicketCells.tsx';
import { TicketDescription, TicketFiles, TicketSla, TicketWork } from './TicketFields.tsx';
import { TicketContacts, TicketLabels } from './TicketLinks.tsx';
import { TicketPropertyBadges } from './TicketProperties.tsx';
import {
  type Ticket,
  useChoices,
  useEditTicket,
  useTicket,
  useTicketRowActions,
} from './queries.ts';

/** A slot's ticket: a spinner while it loads, the refusal when the API gives one. */
const WithTicket = ({ id, children }: { id: string; children: (ticket: Ticket) => ReactNode }) => {
  const ticket = useTicket(id);

  if (ticket.isPending) return <Spinner area="lg" />;

  if (ticket.isError) return <PanelError>{ticket.error.message}</PanelError>;

  return children(ticket.data);
};

/** The ticket's name, renamed in place. */
export const TicketTitle = ({ contentId }: TRecordSlotProps) => {
  const ticket = useTicket(contentId);
  const edit = useEditTicket(contentId);

  if (ticket.isPending) return <Skeleton className="h-5 w-40" />;

  if (ticket.isError) return ticket.error.message;

  return (
    <TitleField
      scope={`frontline-ticket.${contentId}.name`}
      value={ticket.data.name}
      canEdit={ticket.data.canEdit}
      onSave={(name) => edit({ name })}
    />
  );
};

/** Under the name: its number, its status to change, and whom it is for, one click away. */
export const TicketSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { data: ticket } = useTicket(contentId);
  const edit = useEditTicket(contentId);

  if (!ticket) return null;

  return (
    <>
      {ticket.number && <span className="text-muted-foreground tabular-nums">{ticket.number}</span>}
      <StatusSelect
        fit
        pipelineId={ticket.pipelineId}
        value={ticket.statusId}
        onChange={(statusId) => edit({ statusId })}
        label={t('status', 'Status')}
        disabled={!ticket.canMove}
      />
      {ticket.state === 'archived' && (
        <Badge variant="secondary">{t('archived', 'Archived')}</Badge>
      )}
      {ticket.customerId && (
        <ContactLink
          contentType="core:customer"
          contentId={ticket.customerId}
          contacts={contactQueries}
        />
      )}
      {ticket.companyId && (
        <ContactLink
          contentType="core:company"
          contentId={ticket.companyId}
          contacts={contactQueries}
        />
      )}
    </>
  );
};

/** How an SLA clock's badge colours read as a fact's. */
const TONES = {
  muted: 'default',
  destructive: 'destructive',
  success: 'success',
  warning: 'warning',
} as const;

/** The pipeline's SLA clocks on the ticket: how long is left, or how each ended. */
const SlaFacts = ({ ticket }: { ticket: Ticket }) => {
  const { t } = useTranslation('frontline');
  const response = useSlaClock(ticket.firstResponseSla, ticket.firstResponseDueAt);
  const resolution = useSlaClock(ticket.resolutionSla, ticket.resolutionDueAt);

  const facts = [
    { label: t('first-response', 'First response'), clock: response },
    { label: t('resolution', 'Resolution'), clock: resolution },
  ].flatMap(({ label, clock }): TRecordFact[] =>
    clock ? [{ label, value: clock.text, tone: TONES[clock.variant] }] : [],
  );

  return facts.length > 0 ? <RecordFacts facts={facts} /> : null;
};

/** What leads the ticket: its SLA clocks and, while it is archived, the way back. */
export const TicketSummary = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const { data: ticket } = useTicket(contentId);
  const edit = useEditTicket(contentId);

  if (!ticket) return null;

  return (
    <>
      <SlaFacts ticket={ticket} />
      {ticket.state === 'archived' && ticket.canEdit && (
        <RecordNextStep text={t('ticket-archived-note', 'It is out of the list and the board')}>
          <Button size="lg" variant="outline" onClick={() => edit({ state: 'active' })}>
            <IconRestore />
            {t('unarchive', 'Unarchive')}
          </Button>
        </RecordNextStep>
      )}
    </>
  );
};

/** The header's menu, a row's (`useTicketActions`). */
export const TicketActions = ({ contentId }: TRecordSlotProps) => {
  const { data } = useTicket(contentId);
  const act = useTicketRowActions();

  return data ? <TicketMenu ticket={data} act={act} /> : null;
};

/**
 * Where the ticket is filed, the inbox conversation it was made from, who made it when, and when
 * its status last moved and it was resolved, read only, at the foot of the tab.
 */
const TicketRecord = ({ ticket }: { ticket: Ticket }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const pipeline = useChoices().pipelines.find((row) => row.id === ticket.pipelineId);

  return (
    <RecordMeta
      createdBy={ticket.createdBy}
      createdAt={ticket.createdAt}
      updatedAt={ticket.updatedAt}
    >
      <InfoRow icon={IconCircles} label={t('channel', 'Channel')}>
        <ChannelLink id={ticket.channelId} />
      </InfoRow>
      {pipeline && (
        <InfoRow icon={IconGitBranch} label={t('pipeline', 'Pipeline')}>
          <RecordLink
            look="chip"
            record={{ contentType: PIPELINE_TYPE, contentId: pipeline.id }}
            title={pipeline.name}
          >
            <span className="truncate">{pipeline.name}</span>
          </RecordLink>
        </InfoRow>
      )}
      {ticket.conversationId && (
        <InfoRow icon={IconMessage} label={t('conversation', 'Conversation')}>
          <Link
            to={conversationPath(ticket.conversationId)}
            className="truncate underline underline-offset-2"
          >
            {t('open-in-inbox', 'Open in inbox')}
          </Link>
        </InfoRow>
      )}
      <InfoRow icon={IconCalendarClock} label={t('status-changed-at', 'Status changed')}>
        {format.dateTime(ticket.statusChangedAt)}
      </InfoRow>
      {ticket.resolvedAt && (
        <InfoRow icon={IconCalendarCheck} label={t('resolved-at', 'Resolved at')}>
          {format.dateTime(ticket.resolvedAt)}
        </InfoRow>
      )}
    </RecordMeta>
  );
};

/**
 * The answers customers sent about the ticket through a form link, newest first, each a link to
 * its submission; nothing when there are none.
 */
const TicketResponses = ({ ticketId }: { ticketId: string }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  const { data: responses = [] } = useQuery(
    orpc.tickets.responses.queryOptions({ input: { id: ticketId } }),
  );

  if (responses.length === 0) return null;

  return (
    <PanelSection title={t('ticket-form-responses', 'Responses')}>
      <RecordRows empty={false}>
        {responses.map((response) => (
          <RecordRow
            key={response.id}
            record={{ contentType: FORM_SUBMISSION_TYPE, contentId: response.id }}
            icon={<IconForms />}
            name={response.formName}
            details={format.dateTime(response.createdAt)}
          />
        ))}
      </RecordRows>
    </PanelSection>
  );
};

/**
 * The Detail tab: the description and files, then who works on it and when, its contacts, SLA and
 * labels, each saved as it changes, the answers sent about it, then where it's filed. Members the
 * ticket's status keeps from editing it read them. Core's Activity tab shows what changed
 * (`activity` in config).
 */
export const TicketDetail = ({ contentId }: TRecordSlotProps) => (
  <WithTicket id={contentId}>
    {(ticket) => (
      <>
        <TicketDescription ticket={ticket} />
        <div className="border-b px-4 py-3 empty:hidden">
          <TicketPropertyBadges ticket={ticket} />
        </div>
        <TicketWork ticket={ticket} />
        <TicketContacts ticket={ticket} />
        <TicketFiles ticket={ticket} />
        <TicketSla ticket={ticket} />
        <TicketLabels ticket={ticket} />
        <TicketResponses ticketId={ticket.id} />
        <TicketRecord ticket={ticket} />
      </>
    )}
  </WithTicket>
);

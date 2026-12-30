// The slots `frontline:ticket` fills in core's side panel (`ui/src/config.tsx`), loaded together.
export { TicketNew as New } from './TicketNew.tsx';

export {
  pipelineLimits,
  ticketAppliesTo,
  ticketContacts,
  TicketRelations,
} from './TicketRelations.tsx';

export {
  TicketActions as Actions,
  TicketDetail as Detail,
  TicketSubtitle as Subtitle,
  TicketSummary as Summary,
  TicketTitle as Title,
} from './TicketPanel.tsx';

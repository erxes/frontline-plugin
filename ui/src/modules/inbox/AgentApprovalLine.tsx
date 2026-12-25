import {
  IconAlertTriangle,
  IconCheck,
  IconClockOff,
  IconLoader2,
  IconX,
} from '@tabler/icons-react';
import { cn } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useMember } from '~/shared/Person.tsx';
import { useApprovalAmount, useApprovals } from './agentApproval.ts';
import type { AgentApproval, Conversation, Message } from './queries.ts';

/** What the agent asked between a message and the one after it, answered or ended, oldest first. */
const settledAfter = (approvals: AgentApproval[], message: Message, next: Message | undefined) =>
  approvals
    .filter(({ status, createdAt }) => {
      const at = new Date(createdAt);

      return status !== 'waiting' && at >= message.createdAt && (!next || at < next.createdAt);
    })
    .toReversed();

const LOOK = {
  running: [IconLoader2, 'text-muted-foreground'],
  done: [IconCheck, 'text-success-text'],
  failed: [IconAlertTriangle, 'text-destructive-text'],
  unknown: [IconAlertTriangle, 'text-warning-text'],
  declined: [IconX, 'text-muted-foreground'],
  expired: [IconClockOff, 'text-muted-foreground'],
  cancelled: [IconX, 'text-muted-foreground'],
} as const;

/** What became of the agent's request, where it asked: "Refund an order $70.00. Bat said yes". */
const AgentApprovalLine = ({ approval }: { approval: AgentApproval }) => {
  const { t } = useTranslation('frontline');
  const amount = useApprovalAmount()(approval);
  const { name } = useMember(approval.decidedBy);
  const { status, reason, summary } = approval;

  if (status === 'waiting') return null;

  const [Icon, color] = LOOK[status];
  const who = name || t('a-teammate', 'A teammate');

  const outcomes = {
    running: t('agent-approval-running', '{{name}} said yes. It is on its way.', { name: who }),
    done: t('agent-approval-done', '{{name}} said yes. Done.', { name: who }),
    failed: t('agent-approval-failed', '{{name}} said yes, but it was refused: {{reason}}', {
      name: who,
      reason: reason ?? '',
    }),
    unknown: t(
      'agent-approval-unknown',
      '{{name}} said yes, but no clear answer came back. Check whether it went through.',
      { name: who },
    ),
    declined: t('agent-approval-declined', '{{name}} said no.', { name: who }),
    expired: t('agent-approval-expired', 'Nobody answered in time. Nothing was done.'),
    cancelled: t(
      'agent-approval-cancelled',
      'Nothing was done: the conversation or the agent’s rules changed.',
    ),
  };

  return (
    <div className="mx-auto mt-3 flex max-w-md items-start gap-2 rounded-md border px-3 py-2 text-sm">
      <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', color)} />
      <p className="min-w-0 wrap-anywhere">
        <span className="font-medium">{[summary, amount].filter(Boolean).join(' · ')}</span>{' '}
        <span className="text-muted-foreground">{outcomes[status]}</span>
      </p>
    </div>
  );
};

/** The agent's answered or ended requests between a message and the next. */
export const SettledApprovals = ({
  conversation,
  between: [message, next],
}: {
  conversation: Conversation;
  between: [Message, Message | undefined];
}) =>
  settledAfter(useApprovals(conversation)?.approvals ?? [], message, next).map((approval) => (
    <AgentApprovalLine key={approval.id} approval={approval} />
  ));

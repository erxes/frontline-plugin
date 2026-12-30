import { IconAlertTriangle, IconHandStop } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Collapsible, ScrollArea, Spinner, toast, useFormat } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { useChange } from '~/shared/hooks.ts';
import { useCan } from '~/shared/permissions.ts';
import { useIsSupport } from '~/shared/support.ts';
import { detailsOf, useApprovalAmount, useApprovals } from './agentApproval.ts';
import { useConversationCustomer } from './ConversationIdentity.tsx';
import type { AgentApproval, Conversation } from './queries.ts';

/** A tap this soon after a request took another's place was meant for the one before it. */
const SETTLE_MS = 500;

/** How many details show before the rest fold. */
const DETAILS_SHOWN = 3;

type Decision = 'approve' | 'decline';

/** The member's yes or no, and what became of it in a toast. */
const useDecide = () => {
  const { t } = useTranslation('frontline');
  const change = useChange(orpc.conversations.key());

  const said = ({ status, reason }: AgentApproval) => {
    if (status === 'done')
      return t('agent-approval-done-toast', 'Done. The agent tells the customer.');

    if (status === 'running')
      return t('agent-approval-running-toast', 'On its way. The conversation shows how it ends.');

    if (status === 'declined')
      return t('agent-approval-declined-toast', 'Not done. The agent tells the customer.');

    if (status === 'failed')
      return t('agent-approval-failed-toast', 'It was refused, so nothing was done: {{reason}}', {
        reason: reason ?? '',
      });

    if (status === 'unknown')
      return t(
        'agent-approval-unknown-toast',
        'No clear answer came back. Check whether it went through before you do it again.',
      );

    return status === 'expired'
      ? t('agent-approval-expired-toast', 'Too late: the request expired and nothing was done.')
      : t(
          'agent-approval-cancelled-toast',
          'Nothing was done: the conversation or the agent’s rules changed since it asked.',
        );
  };

  return useMutation(
    orpc.conversations.decideAgentApproval.mutationOptions({
      ...change,
      onSuccess: (approval) => {
        toast({
          title: said(approval),
          variant: ['done', 'running', 'declined'].includes(approval.status)
            ? 'default'
            : 'destructive',
        });

        return change.onSuccess();
      },
      // A newer message or another member's answer shows at once, so the card catches up.
      onError: (error) => {
        change.onError(error);
        change.onSuccess();
      },
    }),
  );
};

const Details = ({ approval }: { approval: AgentApproval }) => {
  const { t } = useTranslation('frontline');
  const details = detailsOf(approval);

  const rows = (shown: typeof details) => (
    <dl className="flex flex-col gap-0.5 text-sm">
      {shown.map(({ key, label, value }) => (
        <div key={key} className="flex gap-2">
          <dt className="shrink-0 text-muted-foreground">{label}</dt>
          <dd className="min-w-0 wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );

  if (details.length === 0) return null;

  return (
    <ScrollArea.Root>
      <ScrollArea.Viewport className="max-h-32">
        {rows(details.slice(0, DETAILS_SHOWN))}
        {details.length > DETAILS_SHOWN && (
          <Collapsible>
            <Collapsible.Trigger>
              <span className="flex items-center gap-1 text-sm text-muted-foreground">
                <Collapsible.TriggerIcon />
                {t('agent-approval-details', 'All details')}
              </span>
            </Collapsible.Trigger>
            <Collapsible.Panel>{rows(details.slice(DETAILS_SHOWN))}</Collapsible.Panel>
          </Collapsible>
        )}
      </ScrollArea.Viewport>
      <ScrollArea.Bar />
    </ScrollArea.Root>
  );
};

/** The action and its money at a glance, for whom and until when, then what the call says. */
const Asked = ({
  approval,
  name,
  more,
}: {
  approval: AgentApproval;
  name: string;
  /** How many requests wait behind this one. */
  more: number;
}) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const amount = useApprovalAmount()(approval);
  const until = new Date(approval.expiresAt);

  return (
    <>
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <IconHandStop aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          {t('agent-approval', 'The agent asks first')}
          {more > 0 &&
            ` · ${t('agent-approval-more', '{{count}} more after this', {
              count: more,
            })}`}
        </span>
        <span className="shrink-0 text-xs">
          {t('agent-approval-until', 'until {{time}}', {
            time: `${format.date(until, 'MMM d')}, ${format.time(until)}`,
          })}
        </span>
      </p>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="min-w-0 text-lg font-semibold wrap-anywhere">{approval.summary}</h3>
        {amount && <span className="text-lg font-semibold tabular-nums">{amount}</span>}
        <span className="min-w-0 text-sm text-muted-foreground wrap-anywhere">
          {t('agent-approval-for', 'for {{name}}', { name })}
        </span>
      </div>
      <Details key={approval.id} approval={approval} />
    </>
  );
};

/** What changed since the agent asked, right above the buttons: the member should know it first. */
const Changed = ({ taken, wrote }: { taken: boolean; wrote: string | null }) => {
  const { t } = useTranslation('frontline');

  if (!taken && wrote === null) return null;

  return (
    <p className="flex items-start gap-1.5 text-sm text-warning-text">
      <IconAlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="line-clamp-3 min-w-0 wrap-anywhere">
        {taken
          ? t(
              'agent-approval-taken',
              'A person has this conversation now, so the agent won’t do it. Do it yourself if it’s still needed.',
            )
          : t('agent-approval-wrote', 'They wrote after the agent asked: “{{text}}”', {
              text: wrote || t('a-file', 'A file'),
            })}
      </span>
    </p>
  );
};

/** No on the left, Yes on the right, half the card each: a thumb can't take one for the other. */
const Answers = ({
  deciding,
  taken,
  onDecide,
}: {
  /** The answer on its way, if any. */
  deciding: Decision | null;
  /** A person has the conversation, so the agent acts no more and only No is left. */
  taken: boolean;
  onDecide: (decision: Decision) => void;
}) => {
  const { t } = useTranslation('frontline');
  const [shownAt] = useState(() => performance.now());
  const queryClient = useQueryClient();

  // Asked of the cache, since a second tap can come before the first one's answer renders.
  const decide = (decision: Decision) => {
    const answered = queryClient.isMutating({
      mutationKey: orpc.conversations.decideAgentApproval.mutationKey(),
    });

    if (answered === 0 && performance.now() - shownAt > SETTLE_MS) onDecide(decision);
  };

  if (taken)
    return (
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full sm:h-9 sm:w-auto sm:self-start"
        disabled={deciding !== null}
        onClick={() => decide('decline')}
      >
        {deciding === 'decline' && <Spinner size="sm" />}
        {t('agent-approval-drop', 'Drop the request')}
      </Button>
    );

  return (
    <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
      <Button
        type="button"
        variant="outline"
        className="h-11 sm:h-9"
        disabled={deciding !== null}
        onClick={() => decide('decline')}
      >
        {deciding === 'decline' && <Spinner size="sm" />}
        {t('agent-approval-no', 'No, don’t')}
      </Button>
      <Button
        type="button"
        className="h-11 sm:h-9"
        disabled={deciding !== null}
        onClick={() => decide('approve')}
      >
        {deciding === 'approve' && <Spinner size="sm" />}
        {t('agent-approval-yes', 'Yes, do it')}
      </Button>
    </div>
  );
};

/**
 * What the conversation's agent waits for a yes to do, oldest first, between the thread and the
 * reply, where it stays in view and in reach: the action and its money at a glance, for whom, and
 * what the customer wrote since. A member who may not answer reads it without the buttons.
 */
export const AgentApprovalBar = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const { name } = useConversationCustomer(conversation);
  const may = useCan()('agentApprove');
  const support = useIsSupport();
  const asked = useApprovals(conversation);
  const decide = useDecide();

  const waiting = asked?.approvals.filter(({ status }) => status === 'waiting').toReversed() ?? [];
  const [approval] = waiting;

  if (!asked || !approval) return null;

  const { lastMessage } = asked;
  const wrote = lastMessage && lastMessage.createdAt > new Date(approval.createdAt);
  const taken = conversation.agentMode === 'autopilot' && conversation.operator === 'person';

  return (
    <section
      aria-label={t('agent-approval', 'The agent asks first')}
      className="flex flex-col gap-3 border-t bg-background p-3 sm:px-4"
    >
      <div className="flex flex-col gap-2">
        <Asked approval={approval} name={name} more={waiting.length - 1} />
        <Changed taken={taken} wrote={wrote ? lastMessage.content : null} />
      </div>
      {may && !support ? (
        <Answers
          key={approval.id}
          taken={taken}
          deciding={decide.isPending ? decide.variables.decision : null}
          onDecide={(decision) =>
            decide.mutate({
              id: conversation.id,
              approvalId: approval.id,
              decision,
              lastMessageId: lastMessage?.id ?? null,
            })
          }
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          {support
            ? t(
                'agent-approval-support',
                'erxes support can’t answer this. Someone on the team does.',
              )
            : t('agent-approval-not-you', 'Someone who may approve what agents do answers this.')}
        </p>
      )}
    </section>
  );
};

import { useQuery } from '@tanstack/react-query';
import { useMoney } from 'erxes-ui';
import { orpc } from '~/orpc.ts';
import type { AgentApproval, Conversation } from './queries.ts';

/** What the conversation's agent asked before doing, newest first, and the customer's last message. */
export const useApprovals = ({ id, agentId }: Conversation) =>
  useQuery(
    orpc.conversations.agentApprovals.queryOptions({ input: { id }, enabled: Boolean(agentId) }),
  ).data;

/** The money in a request, as people read it, or nothing when its call carries none. */
export const useApprovalAmount = () => {
  const money = useMoney();

  return ({ amount, currency }: AgentApproval) =>
    amount !== null && currency !== null ? money(amount, currency) : null;
};

/** A field's name as words: `orderNumber` and `order_number` read "Order number". */
const wordsOf = (key: string) => {
  const words = key
    .replaceAll(/([a-z\d])([A-Z])/g, '$1 $2')
    .replaceAll(/[_-]+/g, ' ')
    .toLowerCase();

  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What the call says besides its money, each as words and a value. */
export const detailsOf = ({ input, amount, currency }: AgentApproval) =>
  Object.entries(input)
    .filter(
      ([, value]) =>
        value !== null &&
        value !== '' &&
        (amount === null || (value !== amount && value !== currency)),
    )
    .map(([key, value]) => ({
      key,
      label: wordsOf(key),
      value: typeof value === 'string' ? value : JSON.stringify(value),
    }));

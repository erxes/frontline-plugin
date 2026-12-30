import type { InferClientInputs, InferClientOutputs } from '@orpc/client';
import type { Client } from '@frontline/api';
import { useFormat } from 'erxes-ui';
import { parseAsString, parseAsStringLiteral } from 'nuqs';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { useReportRange } from './period.ts';

export type Report = InferClientOutputs<Client>['reports']['agents'];

export type AgentRow = Report['agents'][number];

export type Outcome = NonNullable<InferClientInputs<Client>['reports']['agentSessions']['outcome']>;

export type Range = ReturnType<typeof useReportRange>;

export const OUTCOMES = ['finished', 'person', 'ongoing'] as const satisfies Outcome[];

/** What each outcome is called. */
export const useOutcomeNames = (): Record<Outcome, string> => {
  const { t } = useTranslation('frontline');

  return {
    finished: t('agent-report-finished', 'Finished without a person'),
    person: t('agent-report-person', 'A person stepped in'),
    ongoing: t('agent-report-ongoing', 'Still open'),
  };
};

/** Which conversations the page lists, kept in its address. */
export const PICKED = { outcome: parseAsStringLiteral(OUTCOMES), agent: parseAsString };

/** The address of the list narrowed to `outcome` and to one agent. */
export const listOf = ({ outcome, agent }: { outcome?: Outcome; agent?: string }) => ({
  search: new URLSearchParams({
    ...(agent && { agent }),
    ...(outcome && { outcome }),
  }).toString(),
});

type ListLinkProps = {
  value: number;
  label: string;
  to: ReturnType<typeof listOf>;
  show: () => void;
};

/** A number that lists the conversations it counts, or plain text when it counts none. */
export const ListLink = ({ value, label, to, show }: ListLinkProps) => {
  const text = useFormat().number(value);

  return value ? (
    <Link to={to} aria-label={`${label}: ${text}`} onClick={show} className="hover:underline">
      {text}
    </Link>
  ) : (
    text
  );
};

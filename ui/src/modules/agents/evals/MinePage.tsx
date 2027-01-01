import { IconHistory } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge, Button, Checkbox, Label, Select, Skeleton, toast } from 'erxes-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { useInboxes } from '~/shared/inboxes.ts';
import { ListEmpty, ListError } from '~/shared/List.tsx';
import { useCan } from '~/shared/permissions.ts';
import { channelsQuery, integrationsQuery } from '~/shared/reference.ts';
import { EvalsFrame } from './AgentEvalsPage.tsx';
import { CheckChips } from './CheckChips.tsx';
import { type Candidate, evalsPath, minePath, useEvalChange, useEvalLabels } from './queries.ts';

const ALL = 'all';

const DAYS = [7, 30, 90];

/** A picker of `options` by id, or every one of them. */
const Pick = ({
  label,
  value,
  options,
  onChange,
  allLabel,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  allLabel?: string;
}) => (
  <div className="flex flex-col gap-1.5">
    <Label>{label}</Label>
    <Select
      value={value}
      onValueChange={(next) => {
        if (typeof next === 'string') onChange(next);
      }}
    >
      <Select.Trigger className="w-52" aria-label={label}>
        <Select.Value>
          {options.find((option) => option.value === value)?.label ?? allLabel}
        </Select.Value>
      </Select.Trigger>
      <Select.Content>
        {allLabel && <Select.Item value={ALL}>{allLabel}</Select.Item>}
        {options.map((option) => (
          <Select.Item key={option.value} value={option.value}>
            {option.label}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  </div>
);

const CandidateRow = ({
  candidate,
  picked,
  onPick,
}: {
  candidate: Candidate;
  picked: boolean;
  onPick: (picked: boolean) => void;
}) => {
  const { t } = useTranslation('frontline');
  const labels = useEvalLabels();
  const id = `mined-${candidate.sourceConversationId}`;

  return (
    <li className="flex gap-3 border-b p-4 last:border-b-0">
      <Checkbox id={id} checked={picked} onCheckedChange={(next) => onPick(next)} />
      <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={id} className="truncate text-sm font-medium">
            {candidate.title}
          </label>
          <p className="line-clamp-4 text-sm wrap-break-word whitespace-pre-wrap">
            {candidate.customerMessage}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="muted">{labels.outcome(candidate.expectedOutcome)}</Badge>
            <CheckChips checks={candidate.checks} />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">
            {t('eval-member-reference', "Member's answer")}
          </span>
          <p className="line-clamp-4 text-sm wrap-break-word whitespace-pre-wrap text-muted-foreground">
            {candidate.referenceAnswer}
          </p>
        </div>
      </div>
    </li>
  );
};

type Filters = { channelId: string; integrationId: string; days: number; includeOpen: boolean };

/**
 * Which channel's or integration's conversations, resolved how recently, and whether open ones too.
 * The member's personal inbox is read only when they pick it.
 */
const MineFilters = ({
  filters,
  onChange,
}: {
  filters: Filters;
  onChange: (filters: Filters) => void;
}) => {
  const { t } = useTranslation('frontline');
  const openId = useId();
  const channels = useQuery(channelsQuery).data?.channels ?? [];

  const personal = useInboxes().data?.find((inbox) => inbox.personal);

  const integrations = (useQuery(integrationsQuery).data ?? []).filter(({ channelId }) =>
    filters.channelId === ALL
      ? channels.some((channel) => channel.id === channelId)
      : channelId === filters.channelId,
  );

  return (
    <div className="flex flex-wrap items-end gap-3">
      <Pick
        label={t('channel', 'Channel')}
        value={filters.channelId}
        allLabel={t('eval-all-team-channels', 'All team channels')}
        options={[
          ...(personal ? [{ value: personal.id, label: t('my-inbox', 'My inbox') }] : []),
          ...channels.map((channel) => ({ value: channel.id, label: channel.name })),
        ]}
        onChange={(channelId) => onChange({ ...filters, channelId, integrationId: ALL })}
      />
      <Pick
        label={t('integration', 'Integration')}
        value={filters.integrationId}
        allLabel={t('all-integrations', 'All integrations')}
        options={integrations.map((one) => ({ value: one.id, label: one.name }))}
        onChange={(integrationId) => onChange({ ...filters, integrationId })}
      />
      <Pick
        label={t('eval-resolved-within', 'Resolved in the last')}
        value={String(filters.days)}
        options={DAYS.map((count) => ({
          value: String(count),
          label: t('eval-days', '{{count}} days', { count }),
        }))}
        onChange={(days) => onChange({ ...filters, days: Number(days) })}
      />
      <div className="flex h-7 items-center gap-2">
        <Checkbox
          id={openId}
          checked={filters.includeOpen}
          onCheckedChange={(includeOpen) => onChange({ ...filters, includeOpen })}
        />
        <Label htmlFor={openId}>{t('eval-include-open', 'Include open chats')}</Label>
      </div>
      {personal?.id === filters.channelId && (
        <output className="w-full text-sm">
          {t(
            'eval-personal-shared',
            'Colleagues who manage integrations will see the cases you add.',
          )}
        </output>
      )}
    </div>
  );
};

/** The cases found, each ticked to add unless the member leaves it out. */
const Candidates = ({
  mined,
  left,
  onLeave,
}: {
  mined: Candidate[];
  left: string[];
  onLeave: (left: string[]) => void;
}) => {
  const { t } = useTranslation('frontline');

  if (mined.length === 0)
    return (
      <ListEmpty
        icon={<IconHistory />}
        title={t('eval-mine-empty', 'No new chats to learn from')}
        description={t(
          'eval-mine-empty-description',
          'Resolved conversations where a member answered the customer show here.',
        )}
      />
    );

  return (
    <ul className="rounded-lg border bg-background">
      {mined.map((candidate) => {
        const id = candidate.sourceConversationId;

        return (
          <CandidateRow
            key={id}
            candidate={candidate}
            picked={!left.includes(id)}
            onPick={(on) => onLeave(on ? left.filter((one) => one !== id) : [...left, id])}
          />
        );
      })}
    </ul>
  );
};

/**
 * `/frontline/agents/:id/evals/mine`: questions customers asked in resolved conversations and
 * what members answered, phone numbers, emails and accounts masked, to keep as eval cases.
 */
export const MinePage = () => {
  const { t } = useTranslation('frontline');
  const { id = '' } = useParams();
  const navigate = useNavigate();

  const [filters, setFilters] = useState<Filters>({
    channelId: ALL,
    integrationId: ALL,
    days: 30,
    includeOpen: false,
  });

  const [left, setLeft] = useState<string[]>([]);
  const change = useEvalChange();
  const manage = useCan()('integrationManage');

  const mined = useQuery(
    orpc.agents.evals.mine.queryOptions({
      input: {
        agentId: id,
        channelId: filters.channelId === ALL ? undefined : filters.channelId,
        integrationId: filters.integrationId === ALL ? undefined : filters.integrationId,
        days: filters.days,
        includeOpen: filters.includeOpen,
        limit: 50,
      },
    }),
  );

  const picked = (mined.data ?? []).filter((one) => !left.includes(one.sourceConversationId));

  const create = useMutation(
    orpc.agents.evals.createCases.mutationOptions({
      ...change,
      onSuccess: (added) => {
        change.onSuccess();
        toast({ title: t('eval-imported', 'Added {{count}} cases', { count: added.length }) });
        void navigate(evalsPath(id));
      },
    }),
  );

  return (
    <EvalsFrame
      agentId={id}
      page={[
        { label: t('eval-evals', 'Evals'), to: evalsPath(id) },
        { label: t('eval-mine', 'From past chats'), to: minePath(id) },
      ]}
      actions={
        manage && (
          <Button
            disabled={picked.length === 0 || create.isPending}
            onClick={() => create.mutate({ agentId: id, cases: picked })}
          >
            {t('eval-import', 'Add {{count}} cases', { count: picked.length })}
          </Button>
        )
      }
    >
      {manage && <MineFilters filters={filters} onChange={setFilters} />}
      {mined.error ? (
        <ListError error={mined.error} retry={() => void mined.refetch()} />
      ) : mined.data ? (
        <Candidates mined={mined.data} left={left} onLeave={setLeft} />
      ) : (
        <Skeleton className="h-60" />
      )}
    </EvalsFrame>
  );
};

import { orpc as core } from '@erxes/core-contract/client';
import type { InferClientInputs, InferClientOutputs } from '@orpc/client';
import type { Client } from '@frontline/api';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast, useConfirm } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { PLUGIN } from '~/plugin.ts';
import { useChange } from '~/shared/hooks.ts';
import { takesNotesOnly } from '~/shared/kinds.tsx';
import { useConfirmDelete } from '~/shared/Records.tsx';
import { agentsQuery, integrationsQuery } from '~/shared/reference.ts';

type Outputs = InferClientOutputs<Client>['agents'];

export type ListedAgent = Outputs['list'][number];

export type Agent = Outputs['get'];

export type Knowledge = Agent['knowledge'][number];

/** Something an agent on a portal can change. */
export type AgentAction = Outputs['actions'][number];

/** What the agent answered in Try it: its text, blocks, model and API calls. */
export type TryAnswer = Outputs['try'];

export const AGENTS_PATH = `/${PLUGIN}/agents`;

export const agentPath = (id: string) => `${AGENTS_PATH}/${encodeURIComponent(id)}`;

/** The address parameter of a new agent's page naming the integration it will answer. */
export const FOR_INTEGRATION = 'integration';

/** Where an agent is made, to answer `integrationId` once saved when one is given. */
export const newAgentPath = (integrationId?: string) =>
  `${AGENTS_PATH}/new${integrationId ? `?${FOR_INTEGRATION}=${encodeURIComponent(integrationId)}` : ''}`;

export const useAgents = () => useQuery(agentsQuery);

export const useAgent = (id: string) =>
  useQuery(orpc.agents.get.queryOptions({ input: { id }, retry: false }));

/** What a change to an agent shows in: the agents, and the integrations they answer. */
export const useAgentChange = () => useChange(orpc.agents.key(), orpc.integrations.key());

/** The fields an agent's form edits. */
export type AgentFields = Pick<
  Agent,
  'name' | 'instructions' | 'provider' | 'model' | 'web' | 'portalId' | 'actionRules'
>;

export const BLANK: AgentFields = {
  name: '',
  instructions: '',
  provider: null,
  model: null,
  web: false,
  portalId: null,
  actionRules: [],
};

export const fieldsOf = ({
  name,
  instructions,
  provider,
  model,
  web,
  portalId,
  actionRules,
}: Agent) => ({
  name,
  instructions,
  provider,
  model,
  web,
  portalId,
  actionRules,
});

type SetAgent = InferClientInputs<Client>['integrations']['setAgent'];

/** Picks who answers an integration, and says it saved. */
export const useSetAgent = () => {
  const { t } = useTranslation('frontline');
  const change = useAgentChange();
  const { confirm } = useConfirm();

  const { mutateAsync, isPending } = useMutation(
    orpc.integrations.setAgent.mutationOptions({
      ...change,
      onSuccess: () => {
        change.onSuccess();
        toast({ title: t('agent-saved', 'Saved') });
      },
    }),
  );

  const setAsync = async (input: SetAgent) => {
    if (input.agentId) {
      const agent = await orpc.integrations.reviewAgent
        .call({ id: input.id, agentId: input.agentId })
        .catch(change.onError);

      if (!agent || !('sources' in agent)) return;
      const { sources, reviewed } = agent;

      if (agent.web) sources.push(t('agent-web-source', 'Web search'));
      await confirm({
        message: t(
          'agent-confirm-sources',
          'Let {{name}} answer customers? Sources include directly attached private articles. Review the list first. {{sources}}',
          {
            name: agent.name,
            sources: sources.join(', ') || t('agent-no-sources', 'No sources attached'),
          },
        ),
        options: { okLabel: t('agent-enable', 'Enable answers') },
      });

      return mutateAsync({ ...input, reviewed });
    }

    return mutateAsync(input);
  };

  return { isPending, set: (input: SetAgent) => void setAsync(input).catch(() => null) };
};

/** The member's integrations an agent can answer: the active ones with someone at the other end. */
export const useAnswerable = () =>
  useQuery({
    ...integrationsQuery,
    select: (rows) =>
      rows.filter((row) => row.isActive && row.isConnected && !takesNotesOnly(row.kind)),
  });

/** Asks for "delete" to be typed, then deletes the agent. */
export const useDeleteAgent = () => {
  const { t } = useTranslation('frontline');
  const confirm = useConfirmDelete();
  const remove = useMutation(orpc.agents.remove.mutationOptions(useAgentChange()));

  return async (id: string, done?: () => void) => {
    await confirm(
      t('delete-agent-confirm', 'Delete this AI agent? People answer its conversations.'),
    );
    remove.mutate({ id }, { onSuccess: done });
  };
};

/**
 * Whether the organisation's owner has yet to let Frontline run agents: core asks for it when
 * Frontline updates. False until core answers.
 */
export const useNeedsApproval = () =>
  useQuery(
    core.plugins.list.queryOptions({
      select: ({ data }) => {
        const installed = data.find((plugin) => plugin.name === PLUGIN)?.installation;

        return Boolean(installed) && !installed?.grantedScopes.includes('agents:run');
      },
    }),
  ).data ?? false;

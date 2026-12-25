import { IconRobot } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Button, Form, PageContainer, ScrollArea, useConfirm } from 'erxes-ui';
import { parseAsString, useQueryState } from 'nuqs';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { AppHeader } from '~/shared/Header.tsx';
import { useCan } from '~/shared/permissions.ts';
import { useLeaveGuard } from '~/shared/Settings.tsx';
import { ActionsCard } from './ActionsCard.tsx';
import { ApprovalNotice } from './ApprovalNotice.tsx';
import { MoreOptions } from './MoreOptions.tsx';
import {
  type AgentFields,
  AGENTS_PATH,
  agentPath,
  BLANK,
  FOR_INTEGRATION,
  useAgentChange,
  useSetAgent,
} from './queries.ts';
import { JobCard } from './JobCard.tsx';
import { starterOf, useStarters } from './starters.ts';
import { WordsCard } from './WordsCard.tsx';

const FORM = 'frontline-new-agent';

/**
 * Saves the agent, has it answer the integration it was made for, and opens its page. A starter
 * that sells, saved without a portal, is asked about first: it can't read prices or availability.
 */
const useMakeAgent = () => {
  const { t } = useTranslation('frontline');
  const { confirm } = useConfirm();
  const starters = useStarters();
  const navigate = useNavigate();
  const [integrationId] = useQueryState(FOR_INTEGRATION, parseAsString);
  const { set } = useSetAgent();
  const create = useMutation(orpc.agents.create.mutationOptions(useAgentChange()));

  const make = async (values: AgentFields) => {
    const blind = Boolean(starterOf(starters, values.instructions)?.portal) && !values.portalId;

    const asked = blind
      ? await confirm({
          message: t(
            'agent-blind-confirm',
            "Save without a business app? It can't read live prices or availability, and hands those questions to a person.",
          ),
          options: { okLabel: t('agent-save-anyway', 'Save anyway') },
        }).then(
          () => true,
          () => false,
        )
      : true;

    if (!asked) return null;

    return create
      .mutateAsync(values)
      .then(({ id }) => {
        if (integrationId) set({ id: integrationId, agentId: id });

        return navigate(agentPath(id), { replace: true });
      })
      .catch(() => null);
  };

  return { make, making: create.isPending };
};

/** A new agent: its words, or a starter's, then its own page for the rest. */
export const NewAgentPage = () => {
  const { t } = useTranslation('frontline');
  const may = useCan()('integrationManage');
  const form = useForm<AgentFields>({ defaultValues: BLANK });
  const { make, making } = useMakeAgent();

  useLeaveGuard(form.formState.isDirty, undefined);

  if (!may) return <Navigate to={AGENTS_PATH} replace />;

  return (
    <PageContainer>
      <AppHeader
        icon={IconRobot}
        app={{ label: t('ai-agents', 'AI agents'), to: AGENTS_PATH }}
        levels={[{ label: t('agent-new', 'Create agent') }]}
      >
        <Button type="submit" form={FORM} disabled={making}>
          {making ? t('saving', 'Saving…') : t('save', 'Save')}
        </Button>
      </AppHeader>
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
          <ApprovalNotice />
          <Form {...form}>
            <form
              id={FORM}
              className="contents"
              onSubmit={(event) => void form.handleSubmit(make)(event)}
            >
              <JobCard starters />
              <ActionsCard />
              <WordsCard />
              <MoreOptions />
            </form>
          </Form>
        </div>
      </ScrollArea>
    </PageContainer>
  );
};

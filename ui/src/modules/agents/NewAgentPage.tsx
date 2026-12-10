import { IconRobot } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Button, Form, PageContainer, ScrollArea, useConfirm } from 'erxes-ui';
import { parseAsString, useQueryState } from 'nuqs';
import { useForm, useFormContext } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { orpc } from '~/orpc.ts';
import { AppHeader } from '~/shared/Header.tsx';
import { ListError } from '~/shared/List.tsx';
import { useCan } from '~/shared/permissions.ts';
import { useLeaveGuard } from '~/shared/Settings.tsx';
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
import { useStarters } from './starters.ts';
import { WordsCard } from './WordsCard.tsx';

const FORM = 'frontline-new-agent';

/** Buttons that fill the form in; words the member typed are asked about first. */
const Starters = () => {
  const { t } = useTranslation('frontline');
  const { confirm } = useConfirm();
  const { getValues, setValue } = useFormContext<AgentFields>();
  const starters = useStarters();

  const start = async ({ name, instructions }: (typeof starters)[number]) => {
    const typed = getValues('instructions').trim();

    if (typed && !starters.some((starter) => starter.instructions.trim() === typed))
      await confirm({ message: t('agent-starter-confirm', 'Replace your instructions?') });

    setValue('name', name, { shouldDirty: true, shouldValidate: true });
    setValue('instructions', instructions, { shouldDirty: true, shouldValidate: true });
  };

  return (
    <fieldset
      aria-label={t('agent-starters', 'Start from')}
      className="flex flex-wrap items-center gap-2"
    >
      {starters.map((starter) => (
        <Button
          key={starter.key}
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void start(starter)}
        >
          <starter.icon />
          {starter.title}
        </Button>
      ))}
    </fieldset>
  );
};

/** Saves the agent, has it answer the integration it was made for, and opens its page. */
const useMakeAgent = () => {
  const navigate = useNavigate();
  const [integrationId] = useQueryState(FOR_INTEGRATION, parseAsString);
  const { setAsync } = useSetAgent();
  const create = useMutation(orpc.agents.create.mutationOptions(useAgentChange()));

  const make = (values: AgentFields) =>
    create
      .mutateAsync(values)
      .then(async ({ id }) => {
        if (integrationId) await setAsync({ id: integrationId, agentId: id }).catch(() => null);

        return navigate(agentPath(id), { replace: true });
      })
      .catch(() => null);

  return { make, making: create.isPending };
};

/** A new agent: its words, or a starter's, then its own page for the rest. */
export const NewAgentPage = () => {
  const { t } = useTranslation('frontline');
  const may = useCan()('integrationManage');
  const form = useForm<AgentFields>({ defaultValues: BLANK });
  const { make, making } = useMakeAgent();

  useLeaveGuard(form.formState.isDirty, undefined);

  return (
    <PageContainer>
      <AppHeader
        icon={IconRobot}
        app={{ label: t('ai-agents', 'AI agents'), to: AGENTS_PATH }}
        levels={[{ label: t('agent-new', 'New agent') }]}
      >
        {may && (
          <Button type="submit" form={FORM} disabled={making}>
            {making ? t('saving', 'Saving…') : t('save', 'Save')}
          </Button>
        )}
      </AppHeader>
      {may ? (
        <ScrollArea className="min-h-0 flex-1">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
            <ApprovalNotice />
            <Form {...form}>
              <form
                id={FORM}
                className="contents"
                onSubmit={(event) => void form.handleSubmit(make)(event)}
              >
                <Starters />
                <WordsCard />
                <MoreOptions />
              </form>
            </Form>
          </div>
        </ScrollArea>
      ) : (
        <ListError
          error={new Error(t('agent-no-permission', 'Ask your admin to make an AI agent.'))}
        />
      )}
    </PageContainer>
  );
};

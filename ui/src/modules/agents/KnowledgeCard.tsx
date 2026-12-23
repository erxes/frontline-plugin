import { IconArticle, IconBook, IconFile, IconLock, IconPlus, IconX } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge, Button, Combobox, EntityPicker, Form, Popover, useFormat } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useDebounce } from 'use-debounce';
import { articlePath, topicPath, useAllTopics } from '@/knowledgebase/useKnowledgeBase.ts';
import { orpc } from '~/orpc.ts';
import { useCan } from '~/shared/permissions.ts';
import { SEARCH_PAUSE_MS } from '~/shared/Pickers.tsx';
import { FileDrop } from './FileDrop.tsx';
import { type Agent, type Knowledge, useAgentChange } from './queries.ts';

/** What a row of knowledge gives the agent, or why it gives nothing yet. */
const KnowledgeState = ({ item }: { item: Knowledge }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();

  if (item.articleCount === 0)
    return <Badge variant="warning">{t('agent-no-articles', 'No articles yet')}</Badge>;

  if (item.articleCount !== null)
    return (
      <span>
        {t('agent-articles', {
          defaultValue_one: '{{shown}} article',
          defaultValue_other: '{{shown}} articles',
          count: item.articleCount,
          shown: format.number(item.articleCount),
        })}
      </span>
    );

  if (item.articleStatus !== 'publish')
    return <Badge variant="warning">{t('agent-unpublished', 'Not published')}</Badge>;

  if (item.fileName === null) return <span>{t('article', 'Article')}</span>;

  return (
    <span>
      {t('agent-file-read', {
        defaultValue_one: '{{shown}} word · read',
        defaultValue_other: '{{shown}} words · read',
        count: item.wordCount ?? 0,
        shown: format.number(item.wordCount ?? 0),
      })}
    </span>
  );
};

const KnowledgeRow = ({ item, onRemove }: { item: Knowledge; onRemove?: () => void }) => {
  const { t } = useTranslation('frontline');
  const Icon = item.topicId ? IconBook : item.fileName ? IconFile : IconArticle;

  return (
    <li className="flex min-w-0 items-center gap-2 py-1.5">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <Link
        to={item.topicId ? topicPath(item.topicId) : articlePath(item.articleId ?? '')}
        className="min-w-0 flex-1 truncate text-sm hover:underline"
      >
        {item.title}
      </Link>
      <span className="shrink-0 text-xs text-muted-foreground">
        <KnowledgeState item={item} />
      </span>
      {onRemove && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('remove-file', 'Remove {{name}}', { name: item.title })}
          onClick={onRemove}
        >
          <IconX />
        </Button>
      )}
    </li>
  );
};

type Choice = {
  id: string;
  topicId?: string;
  articleId?: string;
  title: string;
  isPrivate: boolean;
};

/** The knowledge bases and articles to add, `search` narrowing both. */
const useChoices = (agent: Agent, search: string) => {
  const [asked] = useDebounce(search.trim(), SEARCH_PAUSE_MS);
  const topics = useAllTopics();

  const found = useQuery(
    orpc.knowledgebase.articles.search.queryOptions({
      input: { search: asked, teamOnly: true },
      enabled: asked.length > 0,
    }),
  );

  const has = new Set(agent.knowledge.map((item) => item.topicId ?? item.articleId));
  const typed = search.trim().toLowerCase();

  const choices: Choice[] = [
    ...topics
      .filter((topic) => topic.title.toLowerCase().includes(typed))
      .map(({ id, title }) => ({ id, topicId: id, title, isPrivate: false })),
    ...(asked ? (found.data?.articles ?? []) : []).map(({ id, title, isPrivate }) => ({
      id,
      articleId: id,
      title,
      isPrivate,
    })),
  ];

  return {
    choices: choices.filter((choice) => !has.has(choice.id)),
    loading: found.isFetching,
    error: found.error,
  };
};

/** Add: a searchable list of the knowledge bases, then of the articles that match. */
const AddKnowledge = ({ agent }: { agent: Agent }) => {
  const { t } = useTranslation('frontline');
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const { choices, loading, error } = useChoices(agent, search);
  const attach = useMutation(orpc.agents.attach.mutationOptions(useAgentChange()));

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setSearch('');
      }}
    >
      <Popover.Trigger
        render={
          <Button type="button" variant="outline" size="sm" disabled={attach.isPending}>
            <IconPlus />
            {t('add', 'Add')}
          </Button>
        }
      />
      <Combobox.Content align="end">
        <EntityPicker
          items={choices}
          itemKey={({ id, title }) => ({ id, label: title })}
          renderItem={({ topicId, title, isPrivate }) => (
            <span className="flex min-w-0 items-center gap-2">
              {topicId ? (
                <IconBook className="size-4" aria-hidden />
              ) : (
                <IconArticle className="size-4" aria-hidden />
              )}
              <span className="truncate">{title}</span>
              {isPrivate && (
                <IconLock className="size-4" aria-label={t('kb-team-only', 'Team only')} />
              )}
            </span>
          )}
          value={[]}
          keepOrder
          loading={loading}
          error={error}
          onSearchChange={setSearch}
          searchPlaceholder={t('agent-find-knowledge', 'Knowledge base or article')}
          onValueChange={([picked]) => {
            const choice = choices.find(({ id }) => id === picked);

            if (!choice) return;

            setOpen(false);
            attach.mutate({ id: agent.id, topicId: choice.topicId, articleId: choice.articleId });
          }}
        />
      </Combobox.Content>
    </Popover>
  );
};

/** What the agent looks things up in: knowledge bases, articles and files; changes save at once. */
export const KnowledgeCard = ({ agent, editable }: { agent: Agent; editable: boolean }) => {
  const { t } = useTranslation('frontline');
  const can = useCan();
  const detach = useMutation(orpc.agents.detach.mutationOptions(useAgentChange()));
  const adds = editable && can('kbView');

  return (
    <Form.Section
      title={t('agent-knowledge', 'Knowledge')}
      action={adds && <AddKnowledge agent={agent} />}
    >
      {agent.knowledge.length > 0 ? (
        <ul aria-label={t('agent-knowledge', 'Knowledge')} className="flex flex-col divide-y">
          {agent.knowledge.map((item) => (
            <KnowledgeRow
              key={item.id}
              item={item}
              onRemove={
                editable ? () => detach.mutate({ id: agent.id, knowledgeId: item.id }) : undefined
              }
            />
          ))}
        </ul>
      ) : (
        !editable && (
          <p className="text-sm text-muted-foreground">{t('agent-knows-nothing', 'Nothing yet')}</p>
        )
      )}
      {adds && can('kbArticleManage') && <FileDrop agentId={agent.id} />}
    </Form.Section>
  );
};

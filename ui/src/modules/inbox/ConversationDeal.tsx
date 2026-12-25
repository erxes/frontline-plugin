import { pluginReadScope } from '@erxes/core-contract';
import { orpc as core } from '@erxes/core-contract/client';
import { IconBriefcase2 } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Button, IconTip, pluginJson, useCurrentRecord, useOpenRecord } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useConversationDraft } from './ConversationTickets.tsx';
import type { Conversation } from './queries.ts';

const DEAL = 'sales:deal';

const LinkedDeal = z.object({
  deal: z.object({ id: z.string(), name: z.string() }).nullable(),
  canCreate: z.boolean(),
});

/** Sales owns the draft and visibility. Refetch when the draft becomes a saved deal. */
export const ConversationDeal = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('frontline');
  const { open, openNew, canOpen } = useOpenRecord();
  const current = useCurrentRecord();
  const draft = useConversationDraft(conversation);

  const sales = useQuery(
    core.plugins.list.queryOptions({
      select: ({ data }) =>
        data.find(
          (plugin) =>
            plugin.name === 'sales' &&
            plugin.installation?.status === 'active' &&
            plugin.manifest?.ui,
        )?.installation,
      staleTime: Infinity,
      retry: false,
      throwOnError: false,
    }),
  ).data;

  const { data } = useQuery({
    queryKey: [
      'frontline',
      'conversation-deal',
      conversation.id,
      current?.contentType === DEAL ? current.contentId : null,
    ],
    enabled: canOpen && Boolean(sales),
    queryFn: ({ signal }) =>
      pluginJson('sales', 'v1/deals/fromConversation', LinkedDeal, {
        method: 'POST',
        json: { conversationId: conversation.id },
        signal,
      }),
    retry: false,
    throwOnError: false,
  });

  if (!sales || !canOpen || !data) return null;
  const { deal, canCreate } = data;

  if (
    !deal &&
    !(canCreate && sales.grantedScopes.includes(pluginReadScope('frontline.inbox.view')))
  )
    return null;

  const label = deal
    ? t('open-deal', 'Open deal {{name}}', { name: deal.name })
    : t('create-deal', 'Create deal');

  const activate = () => {
    if (deal) return open({ contentType: DEAL, contentId: deal.id });

    openNew(DEAL, draft.defaults());
  };

  return (
    <IconTip label={label}>
      <Button
        className="shrink-0"
        size="sm"
        variant={deal ? 'secondary' : 'outline'}
        aria-label={label}
        disabled={!deal && draft.isPending}
        onClick={activate}
      >
        <IconBriefcase2 />
        {deal ? (
          <span className="max-w-24 truncate">{deal.name}</span>
        ) : (
          <span className="hidden @3xl:inline">{label}</span>
        )}
      </Button>
    </IconTip>
  );
};

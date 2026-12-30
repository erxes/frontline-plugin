import { pluginReadScope } from '@erxes/core-contract';
import { orpc as core } from '@erxes/core-contract/client';
import { IconBriefcase2 } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Button, IconTip, pluginJson, useCurrentRecord, useOpenRecord, RecordLink } from 'erxes-ui';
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
  const { openNew, canOpen } = useOpenRecord();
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

  if (deal)
    return (
      <RecordLink
        record={{ contentType: DEAL, contentId: deal.id }}
        title={deal.name}
        look="chip"
        className="shrink-0"
      >
        <IconBriefcase2 aria-hidden className="size-4 shrink-0" />
        <span className="max-w-24 truncate">{deal.name}</span>
      </RecordLink>
    );

  const label = t('create-deal', 'Create deal');

  return (
    <IconTip label={label}>
      <Button
        className="shrink-0"
        size="sm"
        variant="outline"
        aria-label={label}
        disabled={draft.isPending}
        onClick={() => openNew(DEAL, draft.defaults())}
      >
        <IconBriefcase2 />
        <span className="hidden @3xl:inline">{label}</span>
      </Button>
    </IconTip>
  );
};

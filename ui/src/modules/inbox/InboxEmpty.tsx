import { IconInbox, IconProgressCheck } from '@tabler/icons-react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Button, Empty, listFilterQuery } from 'erxes-ui';
import { useQueryStates } from 'nuqs';
import { useTranslation } from 'react-i18next';
import { useChannelScope } from '~/shared/channelScope.ts';
import { ListEmpty } from '~/shared/List.tsx';
import { filtersOn, narrowed } from '~/shared/listPath.ts';
import { RowSkeletons } from './ConversationList.tsx';
import { conversationsOptions } from './queries.ts';

/**
 * The resolved conversations the filter bar would keep, which the list hides until it asks for a
 * status: whether there are any, and `show` to list them.
 */
const useHiddenResolved = () => {
  const channelId = useChannelScope() ?? undefined;
  const [{ advanced, searchValue }, setFilter] = useQueryStates(listFilterQuery);
  const asksStatus = filtersOn(advanced, 'subject.status');
  const resolved = narrowed(advanced, { path: 'subject.status', op: 'in', value: ['resolved'] });

  // The list `show` opens, so it is there at once.
  const { data, isLoading } = useInfiniteQuery({
    ...conversationsOptions(
      { filter: JSON.stringify(resolved), search: searchValue || undefined },
      channelId,
    ),
    enabled: !asksStatus,
    throwOnError: false,
  });

  return {
    isLoading,
    any: !asksStatus && Boolean(data?.pages[0]?.conversations.length),
    show: () => void setFilter({ advanced: resolved }, { history: 'push' }),
  };
};

/**
 * No conversation yet, none the filters match, or all of them resolved, which it offers to show; a
 * channel admin can add a messenger.
 */
export const InboxEmpty = ({ onConnect }: { onConnect?: () => void }) => {
  const { t } = useTranslation('frontline');
  const resolved = useHiddenResolved();

  if (resolved.isLoading) return <RowSkeletons />;

  if (resolved.any)
    return (
      <Empty variant="outline" className="m-3">
        <Empty.Header>
          <Empty.Media>
            <IconProgressCheck />
          </Empty.Media>
          <Empty.Title>{t('all-resolved', 'All resolved')}</Empty.Title>
          <Empty.Description>
            {t('all-resolved-description', 'Nothing here is waiting for you.')}
          </Empty.Description>
        </Empty.Header>
        <Empty.Content>
          <Button variant="outline" onClick={resolved.show}>
            {t('show-resolved', 'Show resolved')}
          </Button>
        </Empty.Content>
      </Empty>
    );

  return (
    <ListEmpty
      icon={<IconInbox />}
      title={t('no-conversations-yet', 'No conversations yet')}
      description={t(
        'no-conversations-description',
        'Conversations from your channels’ messengers and integrations land here.',
      )}
      action={
        onConnect && <Button onClick={onConnect}>{t('add-messenger', 'Add messenger')}</Button>
      }
    />
  );
};

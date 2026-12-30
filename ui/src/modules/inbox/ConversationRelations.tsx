import { useInfiniteQuery } from '@tanstack/react-query';
import { RelativeDateDisplay, type TRecordContacts } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { CONVERSATION_TYPE } from '~/plugin.ts';
import { KindIcon } from '~/shared/kinds.tsx';
import { usePaged, pageOptions, type PageParam } from '~/shared/paging.ts';
import { LoadPage } from '~/shared/List.tsx';
import { TabBody, RecordRows, RecordRow } from '~/shared/RecordRows.tsx';
import { useStatusNames } from './InboxFilter.tsx';

/** The member's conversations with these customers, resolved ones too, latest message first. */
const useCustomerConversations = ({ customerIds }: TRecordContacts) => {
  const filter = {
    match: 'all',
    rules: [
      { path: 'subject.status', op: 'in', value: ['new', 'open', 'resolved'] },
      { path: 'subject.customerId', op: 'in', value: customerIds },
    ],
  };

  return usePaged(
    useInfiniteQuery({
      ...orpc.conversations.list.infiniteOptions({
        input: ({ cursor }: PageParam) => ({ filter: JSON.stringify(filter), cursor }),
        ...pageOptions,
      }),
      enabled: customerIds.length > 0,
    }),
    (page) => page.conversations,
  );
};

/**
 * The Conversations tab on a customer's panel: the conversations of the member's channels with
 * them, each a link to it.
 */
export const ConversationRelations = (contacts: TRecordContacts) => {
  const { t } = useTranslation('frontline');
  const conversations = useCustomerConversations(contacts);
  const statuses = useStatusNames();

  return (
    <TabBody>
      <LoadPage paging={conversations} newer />
      <RecordRows
        loading={conversations.isLoading}
        error={conversations.error}
        empty={conversations.rows.length === 0}
        none={t('no-conversations-yet', 'No conversations yet')}
      >
        {conversations.rows.map((conversation) => (
          <RecordRow
            key={conversation.id}
            record={{ contentType: CONVERSATION_TYPE, contentId: conversation.id }}
            icon={<KindIcon kind={conversation.kind} />}
            name={conversation.content || conversation.integrationName}
            closed={conversation.status === 'resolved'}
            details={
              <>
                <span>{statuses[conversation.status]}</span>
                <span className="truncate">{conversation.channelName}</span>
                <RelativeDateDisplay.Value value={conversation.lastMessageAt.toISOString()} />
              </>
            }
          />
        ))}
      </RecordRows>
      <LoadPage paging={conversations} />
    </TabBody>
  );
};

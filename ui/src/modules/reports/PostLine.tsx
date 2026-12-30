import { useQuery } from '@tanstack/react-query';
import { RecordLink } from 'erxes-ui';
import { orpc } from '~/orpc.ts';
import { CONVERSATION_TYPE } from '~/plugin.ts';

/**
 * A Facebook or Instagram post by the start of its text, read from Meta through a thread under
 * it, else by its id: a link to that thread.
 */
export const PostLine = ({
  postId,
  conversationId,
}: {
  postId: string;
  conversationId: string;
}) => {
  const post = useQuery(
    orpc.integrations.meta.posts.get.queryOptions({ input: { conversationId } }),
  );

  return (
    <RecordLink record={{ contentType: CONVERSATION_TYPE, contentId: conversationId }}>
      <span className="block max-w-64 truncate">{post.data?.content || postId}</span>
    </RecordLink>
  );
};

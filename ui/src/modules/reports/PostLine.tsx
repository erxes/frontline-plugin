import { useQuery } from '@tanstack/react-query';
import { useOpenRecord } from 'erxes-ui';
import { orpc } from '~/orpc.ts';
import { CONVERSATION_TYPE } from '~/plugin.ts';

/**
 * A Facebook or Instagram post by the start of its text, else by its id. Until a job has read the
 * post, its text comes from Meta through a thread under it. It opens that thread in core's side
 * panel.
 */
export const PostLine = ({
  postId,
  conversationId,
  content,
}: {
  postId: string;
  conversationId: string;
  content: string | null;
}) => {
  const { open } = useOpenRecord();

  const post = useQuery(
    orpc.integrations.meta.posts.get.queryOptions({
      input: { conversationId },
      enabled: content === null,
    }),
  );

  return (
    <button
      type="button"
      className="block max-w-64 truncate text-left hover:underline"
      onClick={() => open({ contentType: CONVERSATION_TYPE, contentId: conversationId })}
    >
      {content || post.data?.content || postId}
    </button>
  );
};

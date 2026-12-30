import { IconExternalLink } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useOpenRecord } from 'erxes-ui';
import { orpc } from '~/orpc.ts';
import { CONVERSATION_TYPE } from '~/plugin.ts';

/** An icon that opens `url` in a new tab. */
export const PageLink = ({ url, label }: { url: string; label: string }) => (
  <a
    href={url}
    target="_blank"
    rel="noreferrer"
    aria-label={label}
    className="inline-flex hover:underline"
  >
    <IconExternalLink className="size-4" />
  </a>
);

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
      className="block max-w-full truncate text-left hover:underline"
      onClick={() => open({ contentType: CONVERSATION_TYPE, contentId: conversationId })}
    >
      {content || post.data?.content || postId}
    </button>
  );
};

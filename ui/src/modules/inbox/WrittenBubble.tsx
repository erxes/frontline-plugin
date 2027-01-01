import type { ComponentProps } from 'react';
import { useWriter } from './ConversationIdentity.tsx';
import { Bubble } from './MessageBubble.tsx';
import type { Conversation } from './queries.ts';

/** A message's bubble under the name of whoever wrote it. */
export const WrittenBubble = ({
  conversation,
  ...bubble
}: { conversation: Conversation } & Omit<ComponentProps<typeof Bubble>, 'customer' | 'kind'>) => (
  <Bubble
    {...bubble}
    kind={conversation.kind}
    customer={useWriter(conversation, bubble.message.customerId)}
  />
);

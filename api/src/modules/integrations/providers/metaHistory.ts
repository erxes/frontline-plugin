import { z } from 'zod';
import { inOrder, type InboundMessage } from '../provider.ts';
import { type MetaAccount, watched } from './metaActions.ts';
import { copiesOf, GraphAttachments, graphFilesOf } from './metaFiles.ts';
import { graph } from './metaGraph.ts';

const Paged = z.object({
  paging: z
    .object({ cursors: z.object({ after: z.string() }).partial().optional(), next: z.string() })
    .partial()
    .optional(),
});

const Threads = Paged.extend({
  data: z.array(z.object({ id: z.string(), updated_time: z.coerce.date() })),
});

const Participant = z.object({
  id: z.string(),
  name: z.string().optional(),
  username: z.string().optional(),
});

const Messages = Paged.extend({
  data: z.array(
    GraphAttachments.extend({
      id: z.string(),
      created_time: z.coerce.date(),
      from: Participant,
      to: z.object({ data: z.array(Participant) }),
      message: z.string().default(''),
    }),
  ),
});

const MESSAGE_FIELDS =
  'id,created_time,from,to,message,attachments{file_url,image_data,video_data,name}';

/** Meta's cursor to the next page, while it has one. */
const nextOf = ({ paging }: z.infer<typeof Paged>) =>
  (paging?.next && paging.cursors?.after) || undefined;

/**
 * What `read` lists, newest first, page by page, up to the first item older than `since`.
 * Meta lists threads by their last message and a thread's messages newest first.
 */
const listSince = async <T>(
  read: (after?: string) => Promise<{ items: T[]; next?: string }>,
  timeOf: (item: T) => Date,
  since: Date,
  after?: string,
): Promise<T[]> => {
  const { items, next } = await read(after);
  const recent = items.filter((item) => timeOf(item) >= since);

  if (recent.length < items.length || !next) return recent;

  return [...recent, ...(await listSince(read, timeOf, since, next))];
};

/**
 * The Messenger or Instagram messages of the page's chats from `since` on, oldest first: the
 * customer's, and the page's own replies, which join as the team's. Comments are not chats and
 * stay out.
 */
export const metaHistory = async (
  account: MetaAccount,
  { platform, pageId }: { platform: 'messenger' | 'instagram'; pageId: string },
  since: Date,
): Promise<InboundMessage[]> => {
  const token = account.secret.pageToken;
  const own = account.row.externalId;

  const ask = (path: string, query: Record<string, string>, after?: string) =>
    watched(account, graph(path, token, { query: { ...query, ...(after && { after }) } }));

  const threads = await listSince(
    async (after) => {
      const page = Threads.parse(
        await ask(
          `${pageId}/conversations`,
          { platform, fields: 'id,updated_time', limit: '50' },
          after,
        ),
      );

      return { items: page.data, next: nextOf(page) };
    },
    (thread) => thread.updated_time,
    since,
  );

  const listed = await inOrder(threads, (thread) =>
    listSince(
      async (after) => {
        const page = Messages.parse(
          await ask(`${thread.id}/messages`, { fields: MESSAGE_FIELDS, limit: '100' }, after),
        );

        return { items: page.data, next: nextOf(page) };
      },
      (message) => message.created_time,
      since,
    ),
  );

  return listed
    .flat()
    .flatMap((message): InboundMessage[] => {
      const fromTeam = message.from.id === own;
      const customer = fromTeam ? message.to.data[0] : message.from;

      if (!customer) return [];

      const attachments = graphFilesOf(message);

      return [
        {
          threadId: customer.id,
          messageId: message.id,
          author: { externalId: customer.id, name: customer.name || customer.username },
          text: message.message,
          attachments,
          kept: copiesOf(attachments),
          fromTeam,
          sentAt: message.created_time,
        },
      ];
    })
    .toSorted((a, b) => (a.sentAt?.getTime() ?? 0) - (b.sentAt?.getTime() ?? 0));
};

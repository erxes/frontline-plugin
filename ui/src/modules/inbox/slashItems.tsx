import { memberQueries } from '@erxes/core-contract/client';
import { IconAt, IconTemplate } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { customerTitle, type Editor, editorText, jsonOf, memberName } from 'erxes-ui';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { orpc } from '~/orpc.ts';
import { usePageCustomers } from '~/shared/customers.ts';
import { templatesQuery } from '~/shared/reference.ts';
import type { Conversation } from './queries.ts';

type SlashItems = NonNullable<ComponentProps<typeof Editor>['additionalSlashMenuItems']>;

/** The composer's editor, as erxes-ui's slash menu hands it to each item. */
type ComposerEditor = Parameters<Extract<SlashItems, (...args: never[]) => unknown>>[0];

type Block = ComposerEditor['document'][number];

/** Stored editor blocks, as a template keeps them; BlockNote checks the rest as it inserts them. */
const Blocks = jsonOf(
  z
    .array(
      z.custom<Block>(
        (block) => typeof block === 'object' && block !== null && 'id' in block && 'type' in block,
      ),
    )
    .min(1),
);

/**
 * Puts a template where the cursor is: its blocks, or its HTML or text read as blocks. A template
 * typed into an empty line takes that line's place, and the cursor ends after it.
 */
const insertTemplate = (editor: ComposerEditor, content: string) => {
  const parsed = Blocks.safeParse(content);
  const blocks = parsed.success ? parsed.data : editor.tryParseHTMLToBlocks(content);
  const current = editor.getTextCursorPosition().block;
  const last = editor.insertBlocks(blocks, current, 'after').at(-1);

  if (Array.isArray(current.content) && current.content.length === 0)
    editor.removeBlocks([current]);

  if (last) editor.setTextCursorPosition(last, 'end');
};

/** The composer's slash menu adds the channel's response templates; typing `/` and a name narrows them. */
export const useSlashItems = ({ channelId }: { channelId: string }) => {
  const { t } = useTranslation('frontline');

  const templates =
    useQuery({ ...templatesQuery(channelId), enabled: Boolean(channelId) }).data?.templates ?? [];

  return (editor: ComposerEditor) =>
    templates.map((template) => ({
      title: template.name,
      subtext: editorText(template.content).slice(0, 80),
      group: t('response-templates', 'Response templates'),
      icon: <IconTemplate size={18} />,
      onItemClick: () => insertTemplate(editor, template.content),
    }));
};

/**
 * The people `@` lists: the teammates in a note, and the customers who wrote in a Discord
 * channel in a reply to it. Typing a name narrows them and picking one mentions them.
 */
export const useMentionItems = (note: boolean, { id, kind }: Conversation) => {
  const reply = !note && kind === 'discord';
  const members = useQuery({ ...memberQueries.team, enabled: note }).data?.data ?? [];

  const { data } = useQuery({
    ...orpc.conversations.participants.queryOptions({ input: { id } }),
    enabled: reply,
  });

  const customers = usePageCustomers([
    (data?.participants ?? []).map(({ customerId }) => customerId),
  ]);

  if (!note && !reply) return undefined;

  const people = note
    ? members.map((member) => ({ _id: member.id, fullName: memberName(member) }))
    : [...customers.values()].map((customer) => ({
        _id: customer.id,
        fullName: customerTitle(customer),
      }));

  return (editor: ComposerEditor) =>
    people.map((person) => ({
      title: person.fullName,
      icon: <IconAt size={18} />,
      onItemClick: () => {
        editor.insertInlineContent([{ type: 'mention', props: person }, ' ']);
      },
    }));
};

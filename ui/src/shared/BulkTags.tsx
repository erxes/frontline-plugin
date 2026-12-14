import { IconPlus, IconTag } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, Checkbox, EntityPicker, Popover } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { useChange } from './hooks.ts';
import { tagsOf } from './reference.ts';

export const useCreateTag = (type: 'ticket' | 'conversation', add: (id: string) => void) => {
  const { t } = useTranslation('frontline');
  const create = useMutation(orpc.tags.create.mutationOptions(useChange(orpc.tags.key())));

  return (name: string, clear: () => void) =>
    name && (
      <Button
        variant="ghost"
        className="w-full justify-start"
        disabled={create.isPending}
        onClick={() =>
          create.mutate(
            { type, name },
            {
              onSuccess: (tag) => {
                add(tag.id);
                clear();
              },
            },
          )
        }
      >
        <IconPlus />
        {t('create-tag', 'Create tag: {{name}}', { name })}
      </Button>
    );
};

/** A mixed tag is added to the remaining records. Only a checked tag is removed. */
export const BulkTags = ({
  type,
  rows,
}: {
  type: 'conversation' | 'ticket';
  rows: { id: string; tagIds: string[] }[];
}) => {
  const { t } = useTranslation('frontline');
  const list = useQuery(tagsOf(type));

  const conversations = useMutation(
    orpc.conversations.changeTags.mutationOptions(useChange(orpc.conversations.key())),
  );

  const tickets = useMutation(
    orpc.tickets.changeTags.mutationOptions(useChange(orpc.tickets.key())),
  );

  const change = type === 'ticket' ? tickets : conversations;
  const count = (id: string) => rows.filter((row) => row.tagIds.includes(id)).length;

  const toggle = (tagId: string) => {
    if (!change.isPending)
      change.mutate({
        ids: rows.map((row) => row.id),
        tagId,
        action: count(tagId) === rows.length ? 'remove' : 'add',
      });
  };

  const create = useCreateTag(type, toggle);

  return (
    <Popover>
      <Popover.Trigger
        render={
          <Button variant="secondary">
            <IconTag />
            {t('tag', 'Tag')}
          </Button>
        }
      />
      <Popover.Content className="w-64">
        <EntityPicker
          items={list.data?.data ?? []}
          value={Array<string>()}
          onValueChange={([id]) => {
            if (id) toggle(id);
          }}
          itemKey={(tag) => ({ id: tag.id, label: tag.name })}
          loading={list.isPending}
          error={list.error}
          searchPlaceholder={t('search-tags', 'Search tags')}
          renderItem={({ id, name }) => {
            const n = count(id);

            return (
              <>
                <Checkbox
                  readOnly
                  tabIndex={-1}
                  aria-label={name}
                  checked={n === rows.length}
                  indeterminate={n > 0 && n < rows.length}
                  className="pointer-events-none"
                />
                {name}
              </>
            );
          }}
          renderCreate={change.isPending ? undefined : create}
        />
      </Popover.Content>
    </Popover>
  );
};

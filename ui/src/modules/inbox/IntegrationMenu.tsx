import { IconArchive, IconArrowsExchange, IconRestore, IconTrash } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { useConfirm } from 'erxes-ui';
import { type ComponentProps, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { MoveToChannelDialog } from '~/shared/MoveToChannel.tsx';
import { ActionsMenu } from '~/shared/Records.tsx';
import { type Integration, useIntegrationChange } from './queries.ts';

/**
 * An integration's menu, for its channel's admins: archiving it, moving it to another channel, or
 * deleting it with its conversations, after which `onRemoved` runs. An archived integration takes
 * no new messages and leaves the inbox's pickers, as the old plugin's did.
 */
export const IntegrationMenu = ({
  integration,
  trigger,
  onRemoved,
}: {
  integration: Integration;
  trigger: ComponentProps<typeof ActionsMenu>['trigger'];
  onRemoved?: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const { confirm } = useConfirm();
  const [moving, setMoving] = useState(false);
  const change = useIntegrationChange();
  const update = useMutation(orpc.integrations.update.mutationOptions(change));

  const remove = useMutation(
    orpc.integrations.remove.mutationOptions({
      ...change,
      onSuccess: () => {
        onRemoved?.();
        change.onSuccess();
      },
    }),
  );

  const actions = [
    {
      value: 'archive',
      icon: integration.isActive ? <IconArchive /> : <IconRestore />,
      label: integration.isActive ? t('archive', 'Archive') : t('unarchive', 'Unarchive'),
      onSelect: () => update.mutate({ id: integration.id, isActive: !integration.isActive }),
    },
    {
      value: 'move',
      icon: <IconArrowsExchange />,
      label: t('move-to-channel', 'Move to channel'),
      onSelect: () => setMoving(true),
    },
    {
      value: 'delete',
      icon: <IconTrash />,
      label: t('delete', 'Delete'),
      onSelect: () =>
        void confirm({
          message: t(
            'delete-integration-confirm',
            'Delete this integration and its conversations?',
          ),
        }).then(() => remove.mutate({ id: integration.id })),
    },
  ];

  return (
    <>
      <ActionsMenu trigger={trigger} actions={actions} />
      {moving && (
        <MoveToChannelDialog
          name={integration.name}
          channelId={integration.channelId}
          onMove={(channelId) => update.mutateAsync({ id: integration.id, channelId })}
          onClose={() => setMoving(false)}
        />
      )}
    </>
  );
};

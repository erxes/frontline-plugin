import {
  PanelFormRow,
  RecordActionForm,
  type RecordRef,
  Select,
  toast,
  useOpenRecord,
  useRecordPanel,
} from 'erxes-ui';
import { atom, useAtom, useSetAtom } from 'jotai';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useManagedChannels } from '~/shared/ChannelSelect.tsx';

/** The id of the record whose panel asks for its new channel. */
const movingId = atom<string | null>(null);

/**
 * "Move to channel" in a record's menu: asks for the channel on the record's Detail tab, opening
 * it first when the menu is a list row's or a page's.
 */
export const useStartMove = (record: RecordRef) => {
  const setMoving = useSetAtom(movingId);
  const panel = useRecordPanel();
  const { open } = useOpenRecord();

  return () => {
    setMoving(record.contentId);

    if (panel) panel.setTab('detail');
    else open({ ...record, tab: 'detail' });
  };
};

/**
 * The question itself, in the `Summary` of the record `id` once `useStartMove` asked: another
 * channel the member is an admin of. `onMove` saves it, then a toast says where it went. `children`
 * is the record's next step, whose place the question takes.
 */
export const MoveToChannel = ({
  id,
  channelId,
  onMove,
  children,
}: {
  id: string;
  channelId: string;
  onMove: (channelId: string) => Promise<unknown>;
  children?: ReactNode;
}) => {
  const { t } = useTranslation('frontline');
  const [moving, setMoving] = useAtom(movingId);
  const [target, setTarget] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const targets = useManagedChannels().filter((channel) => channel.id !== channelId);

  if (moving !== id) return children;

  const close = () => {
    setMoving(null);
    setTarget('');
    setSubmitted(false);
  };

  const move = () => {
    setSubmitted(true);

    if (!target) return;

    setSaving(true);

    void onMove(target)
      .then(() => {
        close();

        return toast({
          title: t('resources-moved-to-channel', 'Moved to {{channel}}', {
            channel: targets.find((channel) => channel.id === target)?.name,
          }),
        });
      })
      // The save's own handler says why it was refused; the pick stays to try again.
      .catch(() => undefined)
      .finally(() => setSaving(false));
  };

  const error =
    targets.length === 0
      ? t('move-no-channel', 'You are not an admin of another channel.')
      : submitted && !target
        ? t('choose-channel', 'Choose a channel')
        : undefined;

  return (
    <RecordActionForm
      title={t('move-to-channel', 'Move to channel')}
      submitLabel={t('move', 'Move')}
      saving={saving}
      onSubmit={move}
      onCancel={close}
    >
      <PanelFormRow label={t('channel', 'Channel')} required error={error}>
        <Select value={target} onValueChange={setTarget}>
          <Select.Trigger>
            <Select.Value placeholder={t('choose-channel', 'Choose a channel')} />
          </Select.Trigger>
          <Select.Content>
            {targets.map((channel) => (
              <Select.Item key={channel.id} value={channel.id}>
                {channel.name}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </PanelFormRow>
    </RecordActionForm>
  );
};

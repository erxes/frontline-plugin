import {
  IconDeviceFloppy,
  IconDots,
  IconLoader2,
  IconTrash,
  IconArrowBarToRight,
} from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Button, PanelSection, Skeleton, Spinner, type TRecordSlotProps } from 'erxes-ui';
import { type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShortcutHint } from '@/inbox/ComposerEditor.tsx';
import { useSendShortcut } from '@/inbox/useSendShortcut.ts';
import { TemplateEditor } from './TemplateEditor.tsx';
import { orpc } from '~/orpc.ts';
import { ActionsMenu } from '~/shared/Records.tsx';
import {
  type ResponseTemplate,
  useDeleteTemplates,
  useResponseTemplate,
  useTemplateChange,
} from './useResponseTemplates.ts';
import { PanelError, RecordMeta, TitleField } from '~/shared/Panel.tsx';
import { ChannelLink } from '~/shared/ChannelSelect.tsx';
import { MoveToChannel, useStartMove } from '~/shared/MoveToChannel.tsx';
import { RESPONSE_TEMPLATE_TYPE } from '~/plugin.ts';

const useUpdate = () =>
  useMutation(orpc.responseTemplates.update.mutationOptions(useTemplateChange()));

/** The template's name, renamed in place by its channel's admins. */
export const ResponseTemplateTitle = ({ contentId }: TRecordSlotProps) => {
  const template = useResponseTemplate(contentId);
  const update = useUpdate();

  if (template.isPending) return <Skeleton className="h-5 w-40" />;

  if (template.isError) return template.error.message;

  return (
    <TitleField
      scope={`frontline-response-template.${contentId}.name`}
      value={template.data.name}
      canEdit={template.data.canManage}
      onSave={(name) => update.mutate({ id: contentId, name })}
    />
  );
};

/** Under the name: the channel whose members insert it. */
export const ResponseTemplateSubtitle = ({ contentId }: TRecordSlotProps) => {
  const { data: template } = useResponseTemplate(contentId);

  return template ? <ChannelLink id={template.channelId} /> : null;
};

/** Asks which channel the template moves to, once its menu's "Move to channel" is picked. */
export const ResponseTemplateSummary = ({ contentId }: TRecordSlotProps) => {
  const { data: template } = useResponseTemplate(contentId);
  const update = useUpdate();

  if (!template?.canManage) return null;

  return (
    <MoveToChannel
      id={contentId}
      channelId={template.channelId}
      onMove={(channelId) => update.mutateAsync({ id: contentId, channelId })}
    />
  );
};

/** The header's menu, for its channel's admins: move it to another channel, or delete it. */
export const ResponseTemplateActions = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const template = useResponseTemplate(contentId);
  const { deleteTemplates } = useDeleteTemplates();
  const startMove = useStartMove({ contentType: RESPONSE_TEMPLATE_TYPE, contentId });

  if (!template.data?.canManage) return null;

  return (
    <ActionsMenu
      trigger={
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('template-menu', 'Response template actions')}
        >
          <IconDots />
        </Button>
      }
      actions={[
        {
          value: 'move',
          icon: <IconArrowBarToRight />,
          label: t('move-to-channel', 'Move to channel'),
          onSelect: startMove,
        },
        {
          value: 'delete',
          icon: <IconTrash />,
          label: t('delete', 'Delete'),
          onSelect: () => void deleteTemplates([contentId]),
        },
      ]}
    />
  );
};

/**
 * The template's content in the reply box's card. Its channel's admins save it with Save or Ctrl
 * or ⌘ with Enter, as a reply sends; members read it.
 */
const ContentEditor = ({ template }: { template: ResponseTemplate }) => {
  const { t } = useTranslation('frontline');
  // What the member wrote since the last save; null while it matches the saved template.
  const [draft, setDraft] = useState<string | null>(null);
  const change = useTemplateChange();

  // A refusal shows as the other edits' do, and the draft stays to try again.
  const update = useMutation(
    orpc.responseTemplates.update.mutationOptions({
      ...change,
      onSuccess: () => {
        change.onSuccess();
        setDraft(null);
      },
    }),
  );

  const changed = draft !== null && draft !== template.content;

  const submit = (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();

    if (draft !== null && changed && !update.isPending) {
      update.mutate({ id: template.id, content: draft });
    }
  };

  const shortcut = useSendShortcut({ send: submit });

  return (
    <form ref={shortcut} onSubmit={submit} className="flex flex-col">
      <TemplateEditor
        id={template.id}
        initialContent={template.content}
        readonly={!template.canManage}
        onChange={setDraft}
      >
        <ShortcutHint action={t('shortcut-save', 'to save')} />
        <Button type="submit" disabled={!changed || update.isPending}>
          {update.isPending ? (
            <IconLoader2 aria-hidden className="animate-spin motion-reduce:animate-none" />
          ) : (
            <IconDeviceFloppy />
          )}
          {t('save', 'Save')}
        </Button>
      </TemplateEditor>
    </form>
  );
};

/** The Detail tab: what the template says, then who wrote it. */
export const ResponseTemplateDetail = ({ contentId }: TRecordSlotProps) => {
  const { t } = useTranslation('frontline');
  const template = useResponseTemplate(contentId);

  if (template.isPending) return <Spinner area="lg" />;

  if (template.isError) return <PanelError>{template.error.message}</PanelError>;

  const { data } = template;

  return (
    <>
      <PanelSection title={t('content', 'Content')}>
        <ContentEditor key={data.id} template={data} />
      </PanelSection>
      <RecordMeta
        createdBy={data.createdBy}
        createdAt={data.createdAt}
        updatedAt={data.updatedAt}
      />
    </>
  );
};

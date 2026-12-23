import { useTranslation } from 'react-i18next';
import { FileDropZone, useFileDrop } from '@/knowledgebase/ArticleFiles.tsx';
import { useIncomingFiles } from '@/knowledgebase/incomingFiles.ts';
import { orpc } from '~/orpc.ts';
import { useAgentChange } from './queries.ts';

/** Where a PDF, Word or Excel file is dropped or picked for the agent to look things up in. */
export const FileDrop = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('frontline');
  const { onSuccess } = useAgentChange();

  const incoming = useIncomingFiles(async (file) => {
    await orpc.agents.addFile.call({ id: agentId, file });
    onSuccess();
  });

  const drop = useFileDrop(incoming.addFiles);

  return (
    <div {...drop.handlers}>
      <FileDropZone
        label={t('agent-drop-file', 'Drop PDF, Word or Excel')}
        files={incoming.files}
        dragging={drop.dragging}
        onFiles={incoming.addFiles}
        onStored={incoming.fileStored}
        onRemove={incoming.removeFile}
      />
    </div>
  );
};

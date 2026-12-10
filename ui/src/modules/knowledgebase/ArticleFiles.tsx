import { IconX } from '@tabler/icons-react';
import { Button, Spinner } from 'erxes-ui';
import { type DragEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type Attachment, PendingFile, PickFiles } from '~/shared/Files.tsx';
import type { IncomingFile } from './articleDraft.ts';

/** The files core reads into an article. */
const READABLE = '.pdf,.docx,.xlsx';

/** Whether the editor takes these files itself: pictures, videos and recordings dropped in it. */
const forEditor = (target: EventTarget, files: File[]) =>
  target instanceof Element &&
  target.closest('[contenteditable="true"]') !== null &&
  files.every((file) => /^(image|video|audio)\//.test(file.type));

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

/** Takes files dropped anywhere on the page it is spread on; `dragging` while some are over it. */
export const useFileDrop = (onFiles: (files: File[]) => void) => {
  const [dragging, setDragging] = useState(false);
  // BlockNote passes a drop beside its text on to the editor again, with the same data.
  const [taken] = useState(() => new WeakSet<DataTransfer>());

  return {
    dragging,
    handlers: {
      onDragOver: (event: DragEvent) => {
        if (!hasFiles(event)) return;

        event.preventDefault();
        setDragging(true);
      },
      onDragLeave: (event: DragEvent) => {
        const to = event.relatedTarget;

        if (!(to instanceof Node && event.currentTarget.contains(to))) setDragging(false);
      },
      onDropCapture: (event: DragEvent) => {
        const files = Array.from(event.dataTransfer.files);

        setDragging(false);

        if (files.length === 0 || forEditor(event.target, files)) return;

        event.preventDefault();
        event.stopPropagation();

        if (taken.has(event.dataTransfer)) return;

        taken.add(event.dataTransfer);
        onFiles(files);
      },
    },
  };
};

/** A stored file while core reads it, or why core couldn't. */
const ReadingFile = ({ incoming, onRemove }: { incoming: IncomingFile; onRemove: () => void }) => {
  const { t } = useTranslation('frontline');
  const { name } = incoming.file;

  if (incoming.error)
    return (
      <li role="alert" className="flex items-center gap-2 text-sm text-destructive-text">
        <span className="min-w-0 break-words">{`${name}: ${incoming.error}`}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="ml-auto shrink-0"
          aria-label={t('remove-file', 'Remove {{name}}', { name })}
          onClick={onRemove}
        >
          <IconX />
        </Button>
      </li>
    );

  return (
    <li className="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner size="sm" containerClassName="flex-none" />
      <span className="truncate">{t('kb-reading-file', 'Reading {{name}}', { name })}</span>
    </li>
  );
};

/** Where a file is dropped or picked to fill the article in, and the files on their way. */
export const FileDropZone = ({
  files,
  dragging,
  onFiles,
  onStored,
  onRemove,
}: {
  files: IncomingFile[];
  dragging: boolean;
  onFiles: (files: File[]) => void;
  onStored: (id: string, file: Attachment) => void;
  onRemove: (id: string) => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <div className="flex flex-col gap-2">
      <PickFiles
        label={t('kb-drop-file', 'Drop a PDF, Word or Excel file to fill it in')}
        accept={READABLE}
        multiple
        variant="dashed"
        className="h-16 w-full"
        selected={dragging || undefined}
        onPick={onFiles}
      />
      {files.length > 0 && (
        <ul className="flex flex-col gap-1">
          {files.map((incoming) =>
            incoming.stored ? (
              <ReadingFile
                key={incoming.id}
                incoming={incoming}
                onRemove={() => onRemove(incoming.id)}
              />
            ) : (
              <PendingFile
                key={incoming.id}
                file={incoming.file}
                onLanded={(file) => onStored(incoming.id, file)}
                onRemove={() => onRemove(incoming.id)}
              />
            ),
          )}
        </ul>
      )}
    </div>
  );
};

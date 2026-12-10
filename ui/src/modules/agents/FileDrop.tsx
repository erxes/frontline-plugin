import { IconAlertTriangle, IconFileUpload, IconX } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Button, cn, Spinner, useUpload } from 'erxes-ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { type Attachment, listOf } from '~/shared/Files.tsx';
import { useAgentChange } from './queries.ts';

const ACCEPT = '.pdf,.docx,.xlsx';

/** A file the agent is being given, with why it couldn't be read once it failed. */
type Reading = { file: Attachment; error?: string };

const ReadingRow = ({ reading, onDismiss }: { reading: Reading; onDismiss: () => void }) => {
  const { t } = useTranslation('frontline');
  const { file, error } = reading;

  return (
    <li className="flex min-w-0 items-center gap-2 text-sm">
      {error ? (
        <IconAlertTriangle className="size-4 shrink-0 text-destructive-text" aria-hidden />
      ) : (
        <Spinner size="sm" />
      )}
      <span className="min-w-0 flex-1 truncate">{file.name}</span>
      <span
        role={error ? 'alert' : undefined}
        className={cn('text-xs', error ? 'text-destructive-text' : 'text-muted-foreground')}
      >
        {error ?? t('agent-file-reading', 'Reading…')}
      </span>
      {error && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('remove-file', 'Remove {{name}}', { name: file.name })}
          onClick={onDismiss}
        >
          <IconX />
        </Button>
      )}
    </li>
  );
};

/** The files being read, and `give`, which uploads more and has the agent's knowledge take them. */
const useReading = (agentId: string) => {
  const { upload, isLoading } = useUpload();
  const [reading, setReading] = useState<Reading[]>([]);
  const { onSuccess } = useAgentChange();
  const addFile = useMutation(orpc.agents.addFile.mutationOptions());

  const drop = ({ url }: Attachment) =>
    setReading((was) => was.filter((one) => one.file.url !== url));

  const read = (file: Attachment) => {
    setReading((was) => [...was, { file }]);
    addFile
      .mutateAsync({ id: agentId, file })
      .then(onSuccess)
      .then(
        () => drop(file),
        (error: Error) =>
          setReading((was) =>
            was.map((one) => (one.file.url === file.url ? { file, error: error.message } : one)),
          ),
      );
  };

  const give = (files: File[]) => {
    if (files.length === 0) return;

    upload({
      files: listOf(files),
      afterUpload: ({ response, fileInfo: { name, type, size } }) =>
        read({ url: response, name, type, size }),
    });
  };

  return { reading, uploading: isLoading, give, drop };
};

/** Where a PDF, Word or Excel file is dropped or picked, and how each one's reading goes. */
export const FileDrop = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('frontline');
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const { reading, uploading, give, drop } = useReading(agentId);
  const label = t('agent-drop-file', 'Drop PDF, Word or Excel');

  return (
    <>
      {reading.length > 0 && (
        <ul className="flex flex-col gap-2">
          {reading.map((one) => (
            <ReadingRow key={one.file.url} reading={one} onDismiss={() => drop(one.file)} />
          ))}
        </ul>
      )}
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept={ACCEPT}
        aria-label={label}
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);

          event.target.value = '';
          give(picked);
        }}
      />
      <button
        type="button"
        disabled={uploading}
        onClick={() => input.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          give(Array.from(event.dataTransfer.files));
        }}
        className={cn(
          'flex items-center justify-center gap-2 rounded-lg border border-dashed p-4 text-sm text-muted-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          over && 'border-primary bg-primary/10',
        )}
      >
        {uploading ? <Spinner size="sm" /> : <IconFileUpload className="size-4" aria-hidden />}
        {uploading ? t('uploading', 'Uploading…') : label}
      </button>
    </>
  );
};

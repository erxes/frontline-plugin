import type { InferClientOutputs } from '@orpc/client';
import type { Client } from '@frontline/api';
import { IconFile, IconPhotoPlus, IconUpload, IconX } from '@tabler/icons-react';
import { Button, IconTip, Spinner, Upload, useUpload } from 'erxes-ui';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** A file on core's storage, as every record with files stores it (`api/src/db/table.ts`). */
export type Attachment = InferClientOutputs<Client>['tickets']['get']['attachments'][number];

/** One image: its preview uploads or changes it, the remove button clears it to `null`. */
export const ImageField = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (file: Attachment | null) => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <Upload.Root
      className="flex-wrap min-w-0"
      value={value}
      onChange={({ url, name, type, size }) =>
        onChange(url ? { url, name: name ?? url, type, size } : null)
      }
    >
      <Upload.Preview className={value ? undefined : 'hidden'} />
      {value ? (
        <>
          <Upload.Button type="button" variant="outline" size="sm">
            {t('replace-image', 'Replace')}
          </Upload.Button>
          <Upload.RemoveButton type="button" variant="ghost" />
        </>
      ) : (
        <Upload.Button type="button" variant="dashed" className="h-16">
          <IconPhotoPlus />
          {t('upload-image', 'Upload image')}
        </Upload.Button>
      )}
    </Upload.Root>
  );
};

/** Files as a `FileList`, the shape `useUpload` takes. */
const listOf = (files: File[]) => {
  const data = new DataTransfer();

  for (const file of files) data.items.add(file);

  return data.files;
};

/**
 * A button that opens the file dialog and hands over the files picked; `accept` names the types
 * it takes, `multiple` lets it take several. Given an `icon`, it is that icon alone with `label`
 * on hover, as a composer's tools are.
 */
export const PickFiles = ({
  label,
  accept,
  multiple,
  icon,
  busy,
  variant = 'outline',
  className = 'self-start',
  selected,
  onPick,
}: {
  label: string;
  accept?: string;
  multiple?: boolean;
  icon?: ReactNode;
  busy?: boolean;
  variant?: 'outline' | 'dashed';
  className?: string;
  selected?: boolean;
  onPick: (files: File[]) => void;
}) => {
  const input = useRef<HTMLInputElement>(null);

  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        aria-label={label}
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);

          // Cleared, so picking the same file again still counts.
          event.target.value = '';
          onPick(picked);
        }}
      />
      {icon ? (
        <IconTip label={label}>
          <Button
            type="button"
            variant="ghost"
            tone="muted"
            size="icon"
            aria-label={label}
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {icon}
          </Button>
        </IconTip>
      ) : (
        <Button
          type="button"
          variant={variant}
          className={className}
          selected={selected}
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <IconUpload />
          {label}
        </Button>
      )}
    </>
  );
};

/**
 * One file on its way to core's storage, as a line with a spinner, gone once it lands
 * (`onLanded`). A file that fails stays, saying so beside Remove, so the member sees which one
 * didn't go. Each file uploads on its own, since erxes-ui's `useUpload` stops loading when the
 * first of several lands and calls nothing on a failure.
 */
export const PendingFile = ({
  file,
  hidden,
  onLanded,
  onRemove,
}: {
  file: File;
  hidden?: boolean;
  onLanded: (attachment: Attachment) => void;
  onRemove: () => void;
}) => {
  const { t } = useTranslation('frontline');
  const { upload, isLoading } = useUpload();
  const begun = useRef(false);
  const [started, setStarted] = useState(false);
  const failed = started && !isLoading;

  // The upload starts once the line is on the page.
  const start = (node: HTMLLIElement | null) => {
    if (!node || begun.current) return;

    begun.current = true;
    setStarted(true);
    upload({
      files: listOf([file]),
      afterUpload: ({ response, fileInfo }) =>
        onLanded({ url: response, name: fileInfo.name, type: fileInfo.type, size: fileInfo.size }),
    });
  };

  if (failed)
    return (
      <li hidden={hidden} className="flex items-center gap-2 text-sm text-destructive-text">
        <span className="truncate">
          {t('upload-failed-name', 'Could not upload {{name}}', { name: file.name })}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="ml-auto"
          aria-label={t('remove-file', 'Remove {{name}}', { name: file.name })}
          onClick={onRemove}
        >
          <IconX />
        </Button>
      </li>
    );

  return (
    <li
      ref={start}
      hidden={hidden}
      className="flex items-center gap-2 text-sm text-muted-foreground"
    >
      <Spinner size="sm" containerClassName="flex-none" />
      <span className="truncate">
        {t('uploading-name', 'Uploading {{name}}', { name: file.name })}
      </span>
    </li>
  );
};

/** `PickFiles` that uploads the file picked to core's storage and hands over what it stored. */
export const FilePicker = ({
  onUploaded,
  ...button
}: {
  label: string;
  accept?: string;
  multiple?: boolean;
  icon?: ReactNode;
  onUploaded: (file: Attachment) => void;
}) => {
  const { upload, isLoading } = useUpload();

  return (
    <PickFiles
      {...button}
      busy={isLoading}
      onPick={(files) =>
        upload({
          files: listOf(files),
          afterUpload: ({ response, fileInfo }) =>
            onUploaded({
              url: response,
              name: fileInfo.name,
              type: fileInfo.type,
              size: fileInfo.size,
            }),
        })
      }
    />
  );
};

/**
 * A file as the browser shows it: a video or a recording as its player, an image as its thumbnail
 * and the rest by name, both linked to open in a new tab. A Meta photo's type is the bare `image`.
 */
const FilePreview = ({ file }: { file: Attachment }) => {
  const kind = file.type?.split('/')[0];

  if (kind === 'video')
    return (
      <video
        controls
        preload="metadata"
        src={file.url}
        aria-label={file.name}
        className="max-h-40 rounded-md"
      >
        <track kind="captions" />
      </video>
    );

  if (kind === 'audio')
    return (
      <audio controls preload="metadata" src={file.url} aria-label={file.name}>
        <track kind="captions" />
      </audio>
    );

  return (
    <a
      href={file.url}
      target="_blank"
      rel="noreferrer"
      className="flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 hover:bg-accent"
    >
      {kind === 'image' ? (
        <img src={file.url} alt={file.name} loading="lazy" className="max-h-40 rounded-sm" />
      ) : (
        <>
          <IconFile className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{file.name}</span>
        </>
      )}
    </a>
  );
};

/** Files as `FilePreview` shows them. Given `onRemove`, each has a button that takes it off the list. */
export const FileList = ({
  files,
  onRemove,
}: {
  files: Attachment[];
  onRemove?: (file: Attachment) => void;
}) => {
  const { t } = useTranslation('frontline');

  if (files.length === 0) return null;

  return (
    <ul className="flex flex-wrap gap-2">
      {files.map((file) => (
        <li
          key={file.url}
          className="flex max-w-60 items-center gap-0.5 rounded-md border bg-background text-xs"
        >
          <FilePreview file={file} />
          {onRemove && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('remove-file', 'Remove {{name}}', { name: file.name })}
              onClick={() => onRemove(file)}
            >
              <IconX />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
};

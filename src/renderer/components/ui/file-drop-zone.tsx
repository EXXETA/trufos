import React, { useCallback, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { cn } from '@/lib/utils';
import { RendererEventService } from '@/services/event/renderer-event-service';
import { FolderSearchIcon } from '../icons';

export interface DroppedEntryInfo {
  /** Absolute path to the selected file or directory */
  path: string;
  /** Base name (file or directory) */
  name: string;
  /** True if original dropped item was (or resolved to) a directory */
  isDirectory: boolean;
  /** MIME type of the file (if known) */
  mimeType?: string;
}

/** What the drop zone picks: a file to read, a directory, or a file to write. */
export type PickMode =
  | {
      type: 'open-file';
      /** Accept attribute forwarded to the file input */
      accept?: string;
    }
  | { type: 'directory' }
  | {
      type: 'save';
      /** The options of the save dialog a click opens. Nothing can be dropped. */
      options: Electron.SaveDialogOptions;
    };

const OPEN_FILE: PickMode = { type: 'open-file' };

export interface FileDropZoneProps {
  className?: string;
  /** Callback fired when a file or directory (represented via first contained file) is selected */
  onFileSelected: (entry: DroppedEntryInfo) => void;
  disabled?: boolean;
  title?: string;
  description?: string;
  /** Optional custom icon (component or element) rendered above the title. If not provided, a default Upload icon is shown. Recommended size is 36px */
  icon?: React.ReactNode;
  /** What is picked, a file to read by default */
  mode?: PickMode;
}

// Chromium (Electron) non-standard File System Entry typings (scoped & renamed to avoid DOM lib clashes)
interface FsEntryBaseLite {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}
interface FsFileEntryLite extends FsEntryBaseLite {
  isFile: true;
  file(callback: (file: File) => void, errorCallback?: (err: unknown) => void): void;
}
interface FsDirectoryEntryLite extends FsEntryBaseLite {
  isDirectory: true;
  createReader(): {
    readEntries(success: (entries: FsEntryLite[]) => void, error?: (err: unknown) => void): void;
  };
}
type FsEntryLite = FsFileEntryLite | FsDirectoryEntryLite;
const eventService = RendererEventService.instance;

export const FileDropZone: React.FC<FileDropZoneProps> = ({
  className,
  onFileSelected: onFileSelectedCallback,
  disabled,
  title,
  description,
  icon,
  mode = OPEN_FILE,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isDirectoryMode = mode.type === 'directory';
  // a file to write may not exist yet, so nothing can be dropped to pick it
  const acceptsDrops = !disabled && mode.type !== 'save';

  const onDragOver = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      if (acceptsDrops && !isDragging) setIsDragging(true);
    },
    [isDragging, acceptsDrops]
  );

  const onDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const onSelected = useCallback(
    (file: File | null | undefined, isDirectory: boolean) => {
      if (!file || disabled || isDirectoryMode !== isDirectory) return;
      onFileSelectedCallback({
        name: file.name,
        path: window.electron.getAbsoluteFilePath(file),
        mimeType: isDirectoryMode ? undefined : file.type,
        isDirectory: isDirectoryMode,
      });
    },
    [disabled, isDirectoryMode, onFileSelectedCallback]
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (!acceptsDrops) return;

      const item = e.dataTransfer.items[0];
      if (item == null || item.kind !== 'file') {
        console.info('Dropped item was not a file');
        return;
      }

      const entry = item.webkitGetAsEntry();
      console.debug('File item was dropped:', entry);
      if (entry != null && (entry.isFile || entry.isDirectory))
        onSelected(item.getAsFile(), entry.isDirectory);
    },
    [acceptsDrops, onSelected]
  );

  const onClick = useCallback(async () => {
    if (disabled) return;
    switch (mode.type) {
      case 'open-file':
        inputRef.current?.click();
        return;
      case 'directory': {
        const result = await eventService.showOpenDialog({
          message: title,
          properties: ['openDirectory', 'createDirectory'],
        });
        if (!result.canceled && result.filePaths.length > 0) {
          onFileSelectedCallback({
            name: result.filePaths[0], // TODO: get base name from backend
            path: result.filePaths[0],
            isDirectory: true,
          });
        }
        return;
      }
      case 'save': {
        const { canceled, filePath } = await eventService.showSaveDialog(mode.options);
        if (!canceled && filePath) {
          onFileSelectedCallback({ name: filePath, path: filePath, isDirectory: false });
        }
        return;
      }
    }
  }, [disabled, mode, title, onFileSelectedCallback]);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onClick();
      }
    },
    [onClick]
  );

  return (
    <div
      className={cn(
        'hover:border-primary flex h-full w-full cursor-pointer flex-col items-center justify-center gap-4 border-2 border-dashed p-4 text-center text-sm transition-colors',
        { 'border-primary': isDragging, 'pointer-events-none opacity-60': disabled },
        className
      )}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onClick={onClick}
      onKeyDown={onKeyDown}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
    >
      {icon ?? (isDirectoryMode ? <FolderSearchIcon size={36} /> : <Upload size={36} />)}
      <span className="text-text-primary inline-flex h-4.25 shrink-0 items-start text-sm leading-[1.2] font-normal whitespace-pre">
        {title ?? `Drag & drop a ${isDirectoryMode ? 'folder' : 'file'} here`}
      </span>
      <span className="text-text-secondary inline-flex h-3.75 shrink-0 items-start text-xs leading-[1.2] font-normal whitespace-pre">
        {description ?? ''}
      </span>
      {mode.type === 'open-file' && (
        <input
          ref={inputRef}
          type="file"
          hidden
          onChange={(e) => {
            e.preventDefault();
            onSelected(e.target.files?.[0], false);
          }}
          accept={mode.accept}
        />
      )}
    </div>
  );
};

export default FileDropZone;

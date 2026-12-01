import React, { useCallback, useEffect, useState } from 'react';
import { useStateResettable } from '@/util/react-util';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RendererEventService } from '@/services/event/renderer-event-service';
import { useCollectionActions } from '@/state/collectionStore';
import { Plus } from 'lucide-react';
import { FilePicker } from '@/components/ui/file-picker';
import { DroppedEntryInfo } from '@/components/ui/file-drop-zone';
import { FolderPlusIcon, FolderSearchIcon } from '@/components/icons';
import type { IndexedImporter, QualifiedId } from 'shim/plugin';
import { selectPluginContributions, usePluginStore } from '@/state/pluginStore';
import { showError } from '@/error/errorHandler';
import { showWarningsToast } from '@/components/shared/WarningsToast';
import { FlowSeparator } from '@/components/shared/FlowSeparator';
import { describeFileTypes, ImportExportDialog } from '@/components/shared/ImportExportDialog';

const eventService = RendererEventService.instance;

/** A tab of the import dialog: opening a Trufos collection, or an importer of a plugin. */
type ImportTab = 'Trufos' | QualifiedId;

interface TitleInputProps {
  value: string;
  onChange: (value: string) => void;
}

const TitleInput: React.FC<TitleInputProps> = ({ value, onChange }) => {
  return (
    <div className="flex flex-col gap-2">
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Name of the new collection"
        className="rounded-lg"
      />
    </div>
  );
};

interface ImportTargetProps {
  targetEntry?: DroppedEntryInfo;
  onTargetEntryChange: (entry?: DroppedEntryInfo) => void;
  title: string;
  onTitleChange: (title: string) => void;
}

/** Where an imported collection is written to and its name, shown below the source. */
const ImportTarget: React.FC<ImportTargetProps> = ({
  targetEntry,
  onTargetEntryChange,
  title,
  onTitleChange,
}) => {
  return (
    <>
      <FlowSeparator />
      <FilePicker
        title="Select directory for new collection"
        description="This is where the imported collection will be placed"
        entry={targetEntry}
        icon={<FolderPlusIcon size={36} />}
        onFileSelected={onTargetEntryChange}
        onFileRemoved={() => onTargetEntryChange(undefined)}
        mode={{ type: 'directory' }}
        controlled
      />
      <TitleInput value={title} onChange={onTitleChange} />
    </>
  );
};

interface ImportSourceProps {
  importer: IndexedImporter;
  srcEntry?: DroppedEntryInfo;
  onSrcEntryChange: (entry?: DroppedEntryInfo) => void;
}

/** Picks the file or directory an importer reads. */
const ImportSource: React.FC<ImportSourceProps> = ({
  importer: { name, source, extensions },
  srcEntry,
  onSrcEntryChange,
}) => {
  const isDirectory = source === 'directory';
  const accept = extensions.map((extension) => `.${extension}`).join(',');
  return (
    <FilePicker
      title={
        isDirectory
          ? `Select ${name} collection directory`
          : 'Select file of the original collection'
      }
      description={
        isDirectory
          ? `Select the folder containing the ${name} collection`
          : (describeFileTypes(name, extensions) ?? `Select the file exported by ${name}`)
      }
      mode={
        isDirectory
          ? { type: 'directory' }
          : { type: 'open-file', accept: accept === '' ? undefined : accept }
      }
      entry={srcEntry}
      icon={<FolderSearchIcon size={36} />}
      onFileSelected={onSrcEntryChange}
      onFileRemoved={() => onSrcEntryChange(undefined)}
      controlled
    />
  );
};

export const CollectionImport: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { changeCollection } = useCollectionActions();
  const { importers } = usePluginStore(selectPluginContributions);

  const [strategy, setStrategy] = useState<ImportTab>('Trufos');
  const [srcEntry, setSrcEntry, resetSrcEntry] = useStateResettable<DroppedEntryInfo>();
  const [targetEntry, setTargetEntry, resetTargetEntry] = useStateResettable<DroppedEntryInfo>();
  const [title, setTitle, resetTitle] = useStateResettable('');
  const [isImporting, setIsImporting, resetIsImporting] = useStateResettable(false);

  const importer = importers.find(({ id }) => id === strategy);

  const canImport =
    srcEntry &&
    (strategy === 'Trufos' || (targetEntry != null && title?.trim() !== '')) &&
    !isImporting;

  useEffect(() => {
    resetSrcEntry();
    resetTargetEntry();
    resetTitle();
    resetIsImporting();
  }, [strategy]);

  const doImport = useCallback(async () => {
    setIsImporting(true);
    let dirPath = srcEntry!.path;
    if (strategy !== 'Trufos') {
      try {
        const result = await eventService.importCollection(
          srcEntry!.path,
          targetEntry!.path,
          strategy,
          title!
        );
        dirPath = result.dirPath;
        showWarningsToast(
          'Import incomplete',
          `Collection imported, but ${result.warnings.length} item(s) were skipped because Trufos can only import supported HTTP requests.`,
          result.warnings
        );
      } catch (e) {
        showError(e);
        setIsImporting(false);
        return;
      }
    }

    const opened = await changeCollection(dirPath);
    setIsImporting(false);
    if (opened) onClose();
  }, [srcEntry, targetEntry, strategy, title, onClose, changeCollection]);

  return (
    <ImportExportDialog
      title="Import Collection"
      tabs={[{ id: 'Trufos', name: 'Trufos' }, ...importers]}
      value={strategy}
      onValueChange={(value) => setStrategy(value as ImportTab)}
      tabsDisabled={isImporting}
      // stays open while importing, so the import can neither run twice nor open a collection
      // after the dialog was closed
      onClose={() => !isImporting && onClose()}
      footer={
        <Button onClick={doImport} disabled={!canImport} className="gap-2 font-bold">
          <Plus size={16} />
          {isImporting
            ? 'Importing...'
            : strategy === 'Trufos'
              ? 'Open Collection'
              : 'Complete Import'}
        </Button>
      }
    >
      {strategy === 'Trufos' ? (
        <FilePicker
          title="Select directory of the existing collection"
          description="Select the folder containing the collection.json file"
          entry={srcEntry}
          icon={<FolderSearchIcon size={36} />}
          onFileSelected={setSrcEntry}
          onFileRemoved={() => setSrcEntry(undefined)}
          mode={{ type: 'directory' }}
          controlled
        />
      ) : (
        importer && (
          <>
            <ImportSource importer={importer} srcEntry={srcEntry} onSrcEntryChange={setSrcEntry} />
            <ImportTarget
              targetEntry={targetEntry}
              onTargetEntryChange={setTargetEntry}
              title={title ?? ''}
              onTitleChange={setTitle}
            />
          </>
        )
      )}
    </ImportExportDialog>
  );
};

export default CollectionImport;

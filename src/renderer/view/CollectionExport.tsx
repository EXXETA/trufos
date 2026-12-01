import { type ChangeEvent, type ReactElement, useState } from 'react';
import { Download, FileText, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import { FilePicker } from '@/components/ui/file-picker';
import type { DroppedEntryInfo } from '@/components/ui/file-drop-zone';
import { FolderPlusIcon } from '@/components/icons';
import { FlowSeparator } from '@/components/shared/FlowSeparator';
import { describeFileTypes, ImportExportDialog } from '@/components/shared/ImportExportDialog';
import { showWarningsToast } from '@/components/shared/WarningsToast';
import { toast } from '@/components/ui/sonner';
import { RendererEventService } from '@/services/event/renderer-event-service';
import { useCollectionStore } from '@/state/collectionStore';
import { selectPluginContributions, usePluginStore } from '@/state/pluginStore';
import { showError } from '@/error/errorHandler';
import { cn } from '@/lib/utils';
import { BUILT_IN_EXPORTERS, type ExporterInfo } from 'shim/export';
import type { ExportOptionContribution } from 'shim/plugin';
import { sanitizeTitle } from 'shim/string';

const eventService = RendererEventService.instance;

/** What the user entered for one exporter. It is dropped when another exporter is shown. */
interface ExporterInput {
  exporterId: string;
  /** The values of the options by their ID. */
  values: Record<string, string>;
  /** The file or directory to export to. */
  target?: DroppedEntryInfo;
}

interface ExportOptionFieldProps {
  option: ExportOptionContribution;
  value: string;
  onChange: (value: string) => void;
}

/** A field for an option an exporter declares. */
const ExportOptionField = ({ option, value, onChange }: ExportOptionFieldProps): ReactElement => {
  const id = `export-option-${option.id}`;
  const props = {
    id,
    value,
    placeholder: option.placeholder,
    onChange: (e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value),
  };
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {option.label}
      </label>
      {option.type === 'secret' ? <SecretInput secret {...props} /> : <Input {...props} />}
      {option.description && <p className="text-muted-foreground text-xs">{option.description}</p>}
    </div>
  );
};

interface ExportTargetProps {
  exporter: ExporterInfo;
  /** The title of the collection, the default name of a file. */
  title: string;
  target?: DroppedEntryInfo;
  onTargetChange: (target?: DroppedEntryInfo) => void;
}

/** Picks the file or directory an exporter writes to. */
const ExportTarget = ({
  exporter: { name, target: targetType, extensions },
  title,
  target,
  onTargetChange,
}: ExportTargetProps): ReactElement => {
  const isDirectory = targetType === 'directory';
  const [extension] = extensions;
  return (
    <FilePicker
      title={isDirectory ? 'Select directory to export to' : 'Select file to export to'}
      description={
        isDirectory
          ? `The ${name} collection is written into this directory`
          : (describeFileTypes(name, extensions) ??
            `Select the file to export the ${name} collection to`)
      }
      icon={isDirectory ? <FolderPlusIcon size={36} /> : <FileText size={36} />}
      mode={
        isDirectory
          ? { type: 'directory' }
          : {
              type: 'save',
              options: {
                defaultPath:
                  sanitizeTitle(title) + (extension === undefined ? '' : `.${extension}`),
                filters:
                  extensions.length > 0 ? [{ name, extensions: [...extensions] }] : undefined,
              },
            }
      }
      entry={target}
      onFileSelected={onTargetChange}
      onFileRemoved={() => onTargetChange(undefined)}
      controlled
    />
  );
};

export interface CollectionExportProps {
  onClose: () => void;
}

/**
 * Exports the current collection with a built-in exporter or one of an enabled plugin. Every
 * exporter is described by an {@link ExporterInfo}, and the fields of its options are rendered from
 * it. Only the saved collection is exported, without request drafts and history. The dialog is
 * always open: mount it while it should be shown, so it starts empty every time.
 */
export const CollectionExport = ({ onClose }: CollectionExportProps): ReactElement => {
  const dirPath = useCollectionStore((s) => s.collection?.dirPath);
  const title = useCollectionStore((s) => s.collection?.title ?? 'collection');
  const { exporters: pluginExporters } = usePluginStore(selectPluginContributions);
  const exporters: ExporterInfo[] = [...BUILT_IN_EXPORTERS, ...pluginExporters];

  const [exporterId, setExporterId] = useState<string>(BUILT_IN_EXPORTERS[0].id);
  // applies to every exporter, so it is kept when the user chooses another one
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [input, setInput] = useState<ExporterInput>({ exporterId, values: {} });
  const [isExporting, setIsExporting] = useState(false);

  // fall back to the first exporter if the chosen plugin was disabled in the meantime
  const exporter = exporters.find(({ id }) => id === exporterId) ?? BUILT_IN_EXPORTERS[0];
  const exportsSecrets = includeSecrets && exporter.canExportSecrets;
  // choosing another exporter, or falling back to one, starts with empty options and no target
  const { values, target }: Omit<ExporterInput, 'exporterId'> =
    input.exporterId === exporter.id ? input : { values: {} };
  const updateInput = (changes: Partial<Omit<ExporterInput, 'exporterId'>>) =>
    setInput({ exporterId: exporter.id, values, target, ...changes });

  const handleExport = async () => {
    if (dirPath === undefined || target === undefined || isExporting) return;
    setIsExporting(true);
    try {
      const { warnings } = await eventService.exportCollection(dirPath, target.path, exporter.id, {
        includeSecrets: exportsSecrets,
        settings: Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '')),
      });
      if (warnings.length === 0) {
        toast.success('Collection exported', { description: target.path });
      } else {
        showWarningsToast(
          'Export incomplete',
          `Collection exported to ${target.path}, but ${warnings.length} item(s) could not be exported completely.`,
          warnings
        );
      }
      onClose();
    } catch (error) {
      showError('Failed to export collection', error);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <ImportExportDialog
      title="Export Collection"
      description="Exports the current collection as saved. Unsaved request changes and the request history are not included."
      tabs={exporters}
      value={exporter.id}
      onValueChange={setExporterId}
      tabsDisabled={isExporting}
      // stays open while exporting, so a running export can neither close a reopened dialog nor
      // run twice to the same target
      onClose={() => !isExporting && onClose()}
      footer={
        <Button
          onClick={handleExport}
          disabled={dirPath === undefined || target === undefined || isExporting}
          className="gap-2 font-bold"
        >
          {isExporting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
          {isExporting ? 'Exporting…' : `Export as ${exporter.name}`}
        </Button>
      }
    >
      {exporter.options.map((option) => (
        <ExportOptionField
          key={option.id}
          option={option}
          value={values[option.id] ?? ''}
          onChange={(value) => updateInput({ values: { ...values, [option.id]: value } })}
        />
      ))}

      <div className="flex items-start space-x-2">
        <Checkbox
          id="export-include-secrets"
          checked={exportsSecrets}
          disabled={!exporter.canExportSecrets}
          onCheckedChange={(checked) => setIncludeSecrets(checked === true)}
          className="mt-0.5"
        />
        <label
          htmlFor="export-include-secrets"
          className={cn('text-sm', exporter.canExportSecrets ? 'cursor-pointer' : 'opacity-50')}
        >
          <span className="text-text-primary font-medium">Include secrets</span>
          <span className="text-muted-foreground block">
            {exporter.canExportSecrets
              ? 'Secret variables and auth are decrypted and written into the export as plaintext.'
              : `The ${exporter.name} exporter cannot export secrets.`}
          </span>
        </label>
      </div>

      <FlowSeparator />

      <ExportTarget
        exporter={exporter}
        title={title}
        target={target}
        onTargetChange={(target) => updateInput({ target })}
      />
    </ImportExportDialog>
  );
};

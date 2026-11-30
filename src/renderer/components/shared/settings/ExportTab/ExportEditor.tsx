import { type ChangeEvent, type ReactElement, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { RendererEventService } from '@/services/event/renderer-event-service';
import { useCollectionStore } from '@/state/collectionStore';
import { selectPluginContributions, usePluginStore } from '@/state/pluginStore';
import { showError } from '@/error/errorHandler';
import { toast } from '@/components/ui/sonner';
import { showWarningsToast } from '@/components/shared/WarningsToast';
import { cn } from '@/lib/utils';
import { BUILT_IN_EXPORTERS, type ExporterInfo } from 'shim/export';
import type { ExportOptionContribution } from 'shim/plugin';
import { sanitizeTitle } from 'shim/string';

const eventService = RendererEventService.instance;

/**
 * Asks the user where to write the export.
 * @param exporter the exporter that writes it
 * @param title the title of the collection, the default name of a file
 * @returns the chosen file or directory, or undefined if the user cancelled
 */
async function pickTarget(
  { name, target, extensions }: ExporterInfo,
  title: string
): Promise<string | undefined> {
  if (target === 'directory') {
    const { canceled, filePaths } = await eventService.showOpenDialog({
      title: `Select the directory to export the ${name} collection to`,
      // start in the Downloads folder, like the save dialog of file exporters
      defaultPath: '.',
      properties: ['openDirectory', 'createDirectory'],
    });
    return canceled ? undefined : filePaths[0];
  }

  const [extension] = extensions;
  const { canceled, filePath } = await eventService.showSaveDialog({
    defaultPath: sanitizeTitle(title) + (extension === undefined ? '' : `.${extension}`),
    filters: extensions.length > 0 ? [{ name, extensions: [...extensions] }] : undefined,
  });
  return canceled ? undefined : filePath;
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

/**
 * Lets the user export the current collection with a built-in exporter or one of an enabled
 * plugin. Every exporter is described by an {@link ExporterInfo}, and the fields of its options
 * are rendered from it. Drafts and request history are never exported. Only the persisted
 * collection state is exported, so unsaved changes in this dialog are not included unless saved.
 */
export const ExportEditor = (): ReactElement => {
  const dirPath = useCollectionStore((s) => s.collection?.dirPath);
  const title = useCollectionStore((s) => s.collection?.title ?? 'collection');
  const { exporters: pluginExporters } = usePluginStore(selectPluginContributions);
  const exporters: ExporterInfo[] = [...BUILT_IN_EXPORTERS, ...pluginExporters];

  const [exporterId, setExporterId] = useState<string>(BUILT_IN_EXPORTERS[0].id);
  // applies to every exporter, so it is kept when the user chooses another one
  const [includeSecrets, setIncludeSecrets] = useState(false);

  // the values of the options by their ID, which belong to the exporter they were entered for
  const [settings, setSettings] = useState<{ exporterId: string; values: Record<string, string> }>({
    exporterId,
    values: {},
  });
  const [isExporting, setIsExporting] = useState(false);

  // fall back to the first exporter if the chosen plugin was disabled in the meantime
  const exporter = exporters.find(({ id }) => id === exporterId) ?? BUILT_IN_EXPORTERS[0];
  const exportsSecrets = includeSecrets && exporter.canExportSecrets;
  // choosing another exporter, or falling back to one, starts with empty options
  const values = settings.exporterId === exporter.id ? settings.values : {};
  const setValue = (id: string, value: string) =>
    setSettings({ exporterId: exporter.id, values: { ...values, [id]: value } });

  const handleExport = async () => {
    if (dirPath === undefined || isExporting) return;
    try {
      const targetPath = await pickTarget(exporter, title);
      if (targetPath === undefined) return;

      setIsExporting(true);
      const { warnings } = await eventService.exportCollection(dirPath, targetPath, exporter.id, {
        includeSecrets: exportsSecrets,
        settings: Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '')),
      });
      if (warnings.length === 0) {
        toast.success('Collection exported', { description: targetPath });
      } else {
        showWarningsToast(
          'Export incomplete',
          `Collection exported to ${targetPath}, but ${warnings.length} item(s) could not be exported completely.`,
          warnings
        );
      }
    } catch (error) {
      showError('Failed to export collection', error);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="flex h-full flex-col gap-6 p-4">
      <div>
        <h3 className="text-sidebar-foreground font-medium">Export collection</h3>
        <p className="text-muted-foreground mt-1 text-sm">
          Export this collection for sharing, backup or another tool. Unsaved drafts and request
          history are excluded. Only the saved collection state is exported &mdash; save any pending
          changes first.
        </p>
      </div>

      <div className="space-y-1">
        <label htmlFor="export-format" className="text-sm font-medium">
          Format
        </label>
        <Select value={exporter.id} onValueChange={setExporterId} disabled={isExporting}>
          <SelectTrigger id="export-format" className="w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {exporters.map(({ id, name }) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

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

      {exporter.options.map((option) => (
        <ExportOptionField
          key={option.id}
          option={option}
          value={values[option.id] ?? ''}
          onChange={(value) => setValue(option.id, value)}
        />
      ))}

      <Button
        className="w-fit"
        onClick={handleExport}
        disabled={dirPath === undefined || isExporting}
      >
        {isExporting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        <span className="leading-4 font-bold">
          {isExporting ? 'Exporting…' : `Export as ${exporter.name}…`}
        </span>
      </Button>
    </div>
  );
};

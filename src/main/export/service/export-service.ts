import { InternalError, InternalErrorType } from 'main/error/internal-error';
import type { ExportResult } from 'shim/event-service';
import {
  type BuiltInExportStrategy,
  type ExportStrategy,
  isBuiltInExportStrategy,
} from 'shim/export';
import { PluginService } from 'main/plugin/plugin-service';
import type { CollectionExporter, ExportOptions, ExportWarning } from 'shim/plugin';
import { ZipExporter } from './zip-exporter';

export class ExportService {
  public static readonly instance = new ExportService();

  /** The implementations of `BUILT_IN_EXPORTERS`, one for each of them. */
  private readonly builtInExporters: Record<BuiltInExportStrategy, CollectionExporter> = {
    Zip: new ZipExporter(),
  };

  /**
   * Exports a Trufos collection to the given target path using the given strategy.
   * @param dirPath the collection directory to export
   * @param targetPath the file or directory to write the export to
   * @param strategy the export strategy to use (e.g. Zip), or the ID of an exporter of a plugin
   * @param options what the user chose, including the values of the options of the exporter
   * @returns the problems the exporter reported
   */
  public async exportCollection(
    dirPath: string,
    targetPath: string,
    strategy: ExportStrategy,
    options: ExportOptions
  ): Promise<ExportResult> {
    const exporter = isBuiltInExportStrategy(strategy)
      ? this.builtInExporters[strategy]
      : await PluginService.instance.getExporter(strategy);
    if (exporter === undefined) {
      throw new InternalError(
        InternalErrorType.UNSUPPORTED_EXPORT_STRATEGY,
        `No exporter registered for strategy "${strategy}"`
      );
    }

    // the values of the settings may be secret, so only their IDs are logged
    const settingIds = Object.keys(options.settings);
    logger.info(`Exporting collection from "${dirPath}" to "${targetPath}" using "${strategy}"`, {
      includeSecrets: options.includeSecrets,
      settings: settingIds,
    });
    const warnings: ExportWarning[] = [];
    await exporter.exportCollection(dirPath, targetPath, options, (warning) => {
      logger.warn(`Export warning: ${warning.message}`, warning);
      warnings.push(warning);
    });
    logger.info(`Successfully exported collection to "${targetPath}"`);
    return { warnings };
  }
}

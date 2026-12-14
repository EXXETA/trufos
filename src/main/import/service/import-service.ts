import { InternalError, InternalErrorType } from 'main/error/internal-error';
import { PluginService } from 'main/plugin/plugin-service';
import type { ImportResult } from 'shim/event-service';
import {
  type BuiltInImportStrategy,
  type ImportOptions,
  type ImportStrategy,
  isBuiltInImportStrategy,
} from 'shim/import';
import type { ImportWarning, QualifiedId } from 'shim/plugin';
import { type DirectoryImporter, toDirectoryImporter } from './directory-importer';
import { ZipImporter } from './zip-importer';

export class ImportService {
  public static readonly instance = new ImportService();

  /** The implementations of `BUILT_IN_IMPORTERS`, one for each of them. */
  private readonly builtInImporters: Record<BuiltInImportStrategy, DirectoryImporter> = {
    Zip: new ZipImporter(),
  };

  /**
   * Imports a collection from the given file or directory into a new directory, see
   * `writeImportedCollection()`.
   * @param srcFilePath the file or directory to read from
   * @param targetDirPath the directory the user picked for the import
   * @param strategy the built-in importer (e.g. Zip), or the ID of an importer of a plugin
   * @param options what the user chose, including the values of the options of the importer
   * @returns the directory of the imported collection and the problems the importer reported
   */
  public async importCollection(
    srcFilePath: string,
    targetDirPath: string,
    strategy: ImportStrategy,
    options: ImportOptions
  ): Promise<ImportResult> {
    const importer = isBuiltInImportStrategy(strategy)
      ? this.builtInImporters[strategy]
      : await this.getPluginImporter(strategy);
    if (importer === undefined) {
      throw new InternalError(
        InternalErrorType.UNSUPPORTED_IMPORT_STRATEGY,
        `No importer registered for strategy "${strategy}"`
      );
    }

    // the values of the settings may be secret, so only their IDs are logged
    logger.info(`Importing collection from "${srcFilePath}" using strategy "${strategy}"`, {
      settings: Object.keys(options.settings),
    });
    const warnings: ImportWarning[] = [];
    const dirPath = await importer.importCollection(
      srcFilePath,
      targetDirPath,
      options,
      (warning) => {
        logger.warn(`Import warning: ${warning.message}`, warning);
        warnings.push(warning);
      }
    );
    logger.info(`Successfully imported collection to "${dirPath}"`);
    return { dirPath, warnings };
  }

  private async getPluginImporter(strategy: QualifiedId): Promise<DirectoryImporter | undefined> {
    const importer = await PluginService.instance.getImporter(strategy);
    return importer && toDirectoryImporter(importer);
  }
}

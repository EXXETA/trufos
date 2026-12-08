import type { ImportOptions } from 'shim/import';
import type { ImportWarning } from 'shim/plugin';

/**
 * Imports a collection into a new directory, see `writeImportedCollection()`. The built-in
 * importers implement it directly, the importers of plugins through `PluginImporter`.
 */
export interface Importer {
  /**
   * @param srcFilePath the file or directory to read from
   * @param targetDirPath the directory the user picked for the import
   * @param options what the user chose for the import
   * @param reportWarning receives the problems of this import
   * @returns the directory of the imported collection
   */
  importCollection(
    srcFilePath: string,
    targetDirPath: string,
    options: ImportOptions,
    reportWarning: (warning: ImportWarning) => void
  ): Promise<string>;
}

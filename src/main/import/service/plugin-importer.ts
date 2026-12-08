import { PersistenceService } from 'main/persistence/service/persistence-service';
import type { ImportOptions } from 'shim/import';
import type { CollectionImporter, ImportWarning } from 'shim/plugin';
import { writeImportedCollection } from './import-directory';
import type { Importer } from './importer';

/**
 * Imports with an importer of a plugin: it reads the collection into memory, which is then saved
 * as a new collection, with the title the user entered.
 */
export class PluginImporter implements Importer {
  constructor(private readonly importer: CollectionImporter) {}

  public async importCollection(
    srcFilePath: string,
    targetDirPath: string,
    { title }: ImportOptions,
    reportWarning: (warning: ImportWarning) => void
  ): Promise<string> {
    const collection = await this.importer.importCollection(srcFilePath, reportWarning);
    collection.title = title || collection.title;
    return await writeImportedCollection(targetDirPath, collection.title, async (dirPath) => {
      collection.dirPath = dirPath;
      await PersistenceService.instance.saveCollection(collection, true);
    });
  }
}

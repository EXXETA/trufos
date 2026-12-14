import fs from 'node:fs/promises';
import path from 'node:path';
import { PersistenceService } from 'main/persistence/service/persistence-service';
import { exists, isEmpty } from 'main/util/fs-util';
import type { ImportOptions } from 'shim/import';
import type { CollectionImporter, ImportWarning } from 'shim/plugin';
import { sanitizeTitle, uniqueNameAsync } from 'shim/string';

/**
 * Imports a collection into a new directory, see {@link writeImportedCollection}. `ImportService`
 * runs every import through it: the built-in importers implement it, and the importers of plugins,
 * which only read a collection into memory, are adapted with {@link toDirectoryImporter}.
 */
export interface DirectoryImporter {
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

/**
 * Adapts an importer of a plugin, which reads a collection into memory, to a
 * {@link DirectoryImporter}: the collection is saved as a new collection, with the title the user
 * entered.
 * @param importer the importer of a plugin
 */
export function toDirectoryImporter(importer: CollectionImporter): DirectoryImporter {
  return {
    async importCollection(srcFilePath, targetDirPath, { title }, reportWarning) {
      const collection = await importer.importCollection(srcFilePath, reportWarning);
      collection.title = title || collection.title;
      return await writeImportedCollection(targetDirPath, collection.title, async (dirPath) => {
        collection.dirPath = dirPath;
        await PersistenceService.instance.saveCollection(collection, true);
      });
    },
  };
}

/**
 * Writes an imported collection into a new directory, see {@link getCollectionDirPath}. If writing
 * fails, the directory is removed again, so no partial collection is left behind.
 * @param targetDirPath the directory the user picked for the import
 * @param title the title of the imported collection, used to name a subdirectory
 * @param write writes the collection into the given directory
 * @returns the directory the collection was written to
 */
export async function writeImportedCollection(
  targetDirPath: string,
  title: string,
  write: (dirPath: string) => Promise<void>
): Promise<string> {
  const dirPath = await getCollectionDirPath(targetDirPath, title);
  const dirExistedBefore = await exists(dirPath);
  try {
    await write(dirPath);
  } catch (error) {
    await fs.rm(dirPath, { recursive: true, force: true }).catch(() => {});
    if (dirExistedBefore) await fs.mkdir(dirPath, { recursive: true }).catch(() => {});
    throw error;
  }
  return dirPath;
}

/**
 * Determines the directory the imported collection is written to. An empty or missing target
 * directory becomes the collection directory itself, because nesting another directory inside
 * a directory that the user picked for this very import would not be useful. A used target
 * directory gets a subdirectory named after the collection, suffixed with a counter if that
 * name is taken, so that no existing data is ever overwritten.
 * @param targetDirPath the target directory of the import
 * @param title the title of the imported collection
 * @returns the directory to write the collection to, empty or not existing yet
 */
async function getCollectionDirPath(targetDirPath: string, title: string) {
  if (await isUsableCollectionDir(targetDirPath)) return targetDirPath;

  const dirName = await uniqueNameAsync(
    sanitizeTitle(title),
    async (name) => !(await isUsableCollectionDir(path.join(targetDirPath, name)))
  );
  return path.join(targetDirPath, dirName);
}

/**
 * @param dirPath the directory to check
 * @returns true if the directory is empty or does not exist yet, false otherwise
 */
async function isUsableCollectionDir(dirPath: string) {
  return await isEmpty(dirPath).catch(() => true);
}

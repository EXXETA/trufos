import { randomUUID } from 'node:crypto';
import type {
  Collection,
  CollectionExporter,
  CollectionImporter,
  PluginActivate,
  PluginBodies,
  PluginCollectionReader,
  PluginFileSystem,
} from 'shim/plugin';

/** Reads a JSON file with a `title` into an empty collection with that title. */
function titleImporter(fs: PluginFileSystem): CollectionImporter {
  return {
    async importCollection(srcFilePath: string): Promise<Collection> {
      const { title } = JSON.parse(await fs.readFile(srcFilePath, 'utf8'));
      return {
        id: randomUUID(),
        type: 'collection',
        title,
        dirPath: '',
        lastModified: Date.now(),
        variables: {},
        environments: {},
        children: [],
      };
    },
  };
}

/**
 * Writes a JSON file with the title of the exported collection, the value of its `note` option and
 * the title and text body of each of its top-level requests. Folders are skipped with a warning.
 */
function titleExporter(
  fs: PluginFileSystem,
  collection: PluginCollectionReader,
  bodies: PluginBodies
): CollectionExporter {
  return {
    async exportCollection(dirPath, targetPath, options, reportWarning): Promise<void> {
      const { title, children } = await collection.read(dirPath, options);
      const requests = [];
      for (const child of children) {
        if (child.type === 'folder') {
          reportWarning({ message: 'Folders are not exported', itemName: child.title });
          continue;
        }
        const body = await bodies.openRequestBody(child.dirPath);
        requests.push({ title: child.title, body: body && (await new Response(body).text()) });
      }
      await fs.writeFile(
        targetPath,
        JSON.stringify({ title, note: options.settings.note, requests })
      );
    },
  };
}

export const activate: PluginActivate = (host) => ({
  importers: { title: titleImporter(host.fs) },
  exporters: { title: titleExporter(host.fs, host.collection, host.bodies) },
});

import { text } from 'node:stream/consumers';
import { PersistenceService } from 'main/persistence/service/persistence-service';
import { extractSecrets } from 'main/persistence/service/info-files/latest';
import type {
  CollectionSnapshot,
  RequestSnapshot,
  SnapshotChild,
} from 'main/persistence/service/snapshot';
import { omit } from 'main/util/object-util';
import type { ExportedChild, ExportedCollection, ExportedRequest } from 'shim/plugin';
import { RequestBodyType } from 'shim/objects/request';
import { ScriptType } from 'shim/scripting';

/**
 * Reads the saved state of a collection as the tree of plain data that plugins get from
 * `host.collection`. Drafts are not part of it, the scripts are inline and the text bodies are left
 * out, because they are streamed.
 * @param dirPath the directory of the collection
 * @param includeSecrets whether the secrets (auth and secret variables) are part of the tree
 * @returns a new tree, detached from the persistence layer
 */
export async function readExportedCollection(
  dirPath: string,
  includeSecrets: boolean
): Promise<ExportedCollection> {
  const snapshot = await PersistenceService.instance.walkCollection(dirPath);
  return await toExportedCollection(snapshot, includeSecrets);
}

async function toExportedCollection(
  snapshot: CollectionSnapshot,
  includeSecrets: boolean
): Promise<ExportedCollection> {
  // a deep copy, so that neither removing the secrets nor the plugin changes the snapshot
  const collection = structuredClone(omit({ ...snapshot }, 'children'));
  if (!includeSecrets) extractSecrets(collection);
  return { ...collection, children: await toExportedChildren(snapshot.children, includeSecrets) };
}

function toExportedChildren(
  children: SnapshotChild[],
  includeSecrets: boolean
): Promise<ExportedChild[]> {
  return Promise.all(
    children.map(async (child): Promise<ExportedChild> => {
      if (child.type === 'request') return await toExportedRequest(child, includeSecrets);
      const folder = structuredClone(omit({ ...child }, 'children'));
      if (!includeSecrets) extractSecrets(folder);
      return { ...folder, children: await toExportedChildren(child.children, includeSecrets) };
    })
  );
}

async function toExportedRequest(
  snapshot: RequestSnapshot,
  includeSecrets: boolean
): Promise<ExportedRequest> {
  const request = structuredClone(
    omit({ ...snapshot }, 'getBodyContent', 'getScriptContent', 'draft')
  );
  if (!includeSecrets) extractSecrets(request);
  // the text body is streamed instead, see PluginBodies.openRequestBody()
  if (request.body.type === RequestBodyType.TEXT) delete request.body.text;

  const scripts: ExportedRequest['scripts'] = {};
  for (const type of Object.values(ScriptType)) {
    const script = await snapshot.getScriptContent(type);
    if (script !== undefined) scripts[type] = await text(script);
  }
  return { ...request, scripts };
}

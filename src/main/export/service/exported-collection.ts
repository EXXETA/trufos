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
import { AuthorizationType } from 'shim/objects/auth';
import { RequestBodyType } from 'shim/objects/request';
import type { VariableMap } from 'shim/objects/variables';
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
  // every walk builds a new tree, so it is turned into the exported one in place
  return await toExportedNode(
    await PersistenceService.instance.walkCollection(dirPath),
    includeSecrets
  );
}

function toExportedNode(
  node: CollectionSnapshot,
  includeSecrets: boolean
): Promise<ExportedCollection>;
function toExportedNode(node: SnapshotChild, includeSecrets: boolean): Promise<ExportedChild>;
async function toExportedNode(
  node: CollectionSnapshot | SnapshotChild,
  includeSecrets: boolean
): Promise<ExportedCollection | ExportedChild> {
  if (!includeSecrets) removeSecrets(node);
  if (node.type === 'request') {
    const scripts = await readScripts(node);
    const request = omit(node, 'getBodyContent', 'getScriptContent', 'draft');
    // the text body is streamed instead, see PluginBodies.openRequestBody()
    if (request.body.type === RequestBodyType.TEXT) delete request.body.text;
    return Object.assign(request, { scripts });
  }
  const children = await Promise.all(
    node.children.map((child) => toExportedNode(child, includeSecrets))
  );
  return Object.assign(node, { children });
}

/**
 * Removes the secrets of a node, see `extractSecrets()`. What carries no secret is put back, so that
 * an exporter can still write it: secret variables keep their name with an empty value, and an
 * inherited authorization is kept, because it only refers to the one of the parent.
 */
function removeSecrets(node: CollectionSnapshot | SnapshotChild): void {
  if (node.type !== 'collection') {
    const { auth } = extractSecrets(node);
    if (auth?.type === AuthorizationType.INHERIT) node.auth = auth;
    return;
  }
  const secrets = extractSecrets(node);
  keepNames(node.variables, secrets.variables);
  for (const [key, environment] of Object.entries(secrets.environments)) {
    keepNames(node.environments[key].variables, environment.variables);
  }
}

/** Puts the removed secret variables back into the map, with an empty value. */
function keepNames(variables: VariableMap, secrets: VariableMap): void {
  for (const [key, secret] of Object.entries(secrets)) variables[key] = { ...secret, value: '' };
}

async function readScripts(request: RequestSnapshot): Promise<ExportedRequest['scripts']> {
  const scripts: ExportedRequest['scripts'] = {};
  await Promise.all(
    Object.values(ScriptType).map(async (type) => {
      const script = await request.getScriptContent(type);
      if (script !== undefined) scripts[type] = await text(script);
    })
  );
  return scripts;
}
